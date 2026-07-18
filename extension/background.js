// Service worker: owns the Supabase session (captured from the web app by
// app-bridge.js) and proxies all database calls, so content scripts never
// deal with CORS or tokens.
importScripts("config.js");

const { SUPABASE_URL, SUPABASE_ANON_KEY } = globalThis.LW_CONFIG;

async function getSession() {
  const { session } = await chrome.storage.local.get("session");
  return session ?? null;
}

/** Valid access token, refreshing when close to expiry. Throws "not_connected". */
async function ensureSession() {
  let session = await getSession();
  if (!session) throw new Error("not_connected");
  const now = Math.floor(Date.now() / 1000);
  if ((session.expires_at ?? 0) - 60 > now) return session;

  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY },
    body: JSON.stringify({ refresh_token: session.refresh_token }),
  });
  if (!res.ok) {
    await chrome.storage.local.remove("session");
    throw new Error("not_connected");
  }
  const data = await res.json();
  session = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: data.expires_at ?? now + (data.expires_in ?? 3600),
    user: data.user ? { id: data.user.id, email: data.user.email } : session.user,
  };
  await chrome.storage.local.set({ session });
  return session;
}

async function sb(method, path, body, prefer = "return=minimal") {
  const session = await ensureSession();
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
      Prefer: prefer,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

const CONTACT_COLUMNS =
  "id,first_name,last_name,email,title,company,city,linkedin_url,notes,sources," +
  "last_contacted_at,last_email_at,last_meeting_at";

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      switch (msg.type) {
        case "session.capture": {
          if (msg.session?.access_token && msg.session?.refresh_token) {
            await chrome.storage.local.set({ session: msg.session, capturedAt: Date.now() });
          }
          return { ok: true };
        }
        case "status": {
          const session = await getSession();
          const { capturedAt } = await chrome.storage.local.get("capturedAt");
          return {
            ok: true,
            connected: !!session,
            email: session?.user?.email ?? null,
            capturedAt: capturedAt ?? null,
          };
        }
        case "contacts.list": {
          // Supabase caps each request at 1000 rows — page through by id
          const data = [];
          for (let offset = 0; ; offset += 1000) {
            const page = await sb(
              "GET",
              `contacts?select=${CONTACT_COLUMNS}&order=id.asc&limit=1000&offset=${offset}`,
            );
            data.push(...(page ?? []));
            if (!page || page.length < 1000) break;
          }
          return { ok: true, data };
        }
        case "contacts.update": {
          // every LinkedIn-fed update records "linkedin" in the sources trail
          const patch = { ...msg.patch };
          try {
            const cur = await sb(
              "GET",
              `contacts?id=eq.${encodeURIComponent(msg.id)}&select=sources`,
            );
            const existing = Array.isArray(cur?.[0]?.sources) ? cur[0].sources : [];
            if (!existing.includes("linkedin")) patch.sources = [...existing, "linkedin"];
          } catch (_) {
            // couldn't read current sources — update the fields, skip the trail
          }
          await sb("PATCH", `contacts?id=eq.${encodeURIComponent(msg.id)}`, patch);
          return { ok: true };
        }
        case "contacts.insert": {
          const session = await ensureSession();
          if (!session.user?.id) throw new Error("not_connected");
          const row = { ...msg.row, user_id: session.user.id };
          if (!row.sources) row.sources = [row.source ?? "linkedin"];
          await sb("POST", "contacts", row);
          return { ok: true };
        }
        case "fielddefs.ensure": {
          // register custom categories (Industry, School…) so they show in the app
          const session = await ensureSession();
          if (!session.user?.id) throw new Error("not_connected");
          const keys = [...new Set((msg.keys ?? []).filter(Boolean))];
          if (keys.length > 0) {
            await sb(
              "POST",
              "field_defs?on_conflict=user_id,key",
              keys.map((k) => ({ user_id: session.user.id, key: k, label: k })),
              "resolution=ignore-duplicates,return=minimal",
            );
          }
          return { ok: true };
        }
        default:
          return { ok: false, error: `unknown message: ${msg.type}` };
      }
    } catch (e) {
      return { ok: false, error: String(e && e.message ? e.message : e) };
    }
  })().then(sendResponse);
  return true; // async response
});
