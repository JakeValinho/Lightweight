// Lightweight panel on linkedin.com.
//  • On profile pages: shows your matching contact (title on file, last
//    spoke, notes) with add / update-from-profile actions.
//  • Anywhere: "Sync connections" walks your own connections via LinkedIn's
//    internal API (your session, your data), diffs titles/companies against
//    Lightweight, and lets you apply job changes + add new people.
// NOTE: the connections endpoint is unofficial — if LinkedIn changes it,
// sync falls back with a message pointing at the CSV import in the app.

const CFG = globalThis.LW_CONFIG;

/* ── messaging / data ───────────────────────────────────────────── */

function msg(m) {
  return chrome.runtime.sendMessage(m);
}

let contactsCache = null;
async function loadContacts(force = false) {
  if (!contactsCache || force) {
    const res = await msg({ type: "contacts.list" });
    if (!res?.ok) throw new Error(res?.error ?? "failed to load contacts");
    contactsCache = res.data ?? [];
  }
  return contactsCache;
}

/* ── helpers ────────────────────────────────────────────────────── */

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
}

function slugFromUrl(url) {
  if (!url) return null;
  const m = String(url).toLowerCase().match(/linkedin\.com\/in\/([^/?#]+)/);
  return m ? decodeURIComponent(m[1]).replace(/\/+$/, "") : null;
}

function nameKey(first, last) {
  return `${(first ?? "").trim()} ${(last ?? "").trim()}`.trim().toLowerCase();
}

/** "VP, Sales at Acme Corp | ex-Google" → { title: "VP, Sales", company: "Acme Corp" } */
function parseHeadline(headline) {
  if (!headline) return { title: null, company: null };
  const first = headline.split("|")[0].trim();
  const m = first.match(/^(.*?)\s+(?:at|@)\s+(.+)$/i);
  if (m) return { title: m[1].trim() || null, company: m[2].trim() || null };
  return { title: first || null, company: null };
}

function relTime(iso) {
  if (!iso) return "never";
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (days <= 0) return "today";
  if (days < 7) return `${days} d ago`;
  if (days < 30) return `${Math.floor(days / 7)} w ago`;
  if (days < 365) return `${Math.floor(days / 30)} mo ago`;
  return `${Math.floor(days / 365)} y ago`;
}

function lastSpoke(c) {
  const dates = [c.last_contacted_at, c.last_email_at, c.last_meeting_at].filter(Boolean).sort();
  return dates.length ? dates[dates.length - 1] : null;
}

function matchContact(contacts, slug, fullName) {
  if (slug) {
    const bySlug = contacts.find((c) => slugFromUrl(c.linkedin_url) === slug);
    if (bySlug) return bySlug;
  }
  if (fullName) {
    const key = fullName.trim().toLowerCase();
    const hits = contacts.filter((c) => nameKey(c.first_name, c.last_name) === key);
    if (hits.length === 1) return hits[0];
  }
  return null;
}

/* ── profile page scraping (best-effort; LinkedIn DOM shifts) ───── */

function scrapeProfile() {
  const name = document.querySelector("main h1")?.textContent?.trim() ?? null;
  const headline =
    document.querySelector("main .text-body-medium.break-words")?.textContent?.trim() ??
    document.querySelector("main .text-body-medium")?.textContent?.trim() ??
    null;
  const location =
    document
      .querySelector("main .text-body-small.inline.t-black--light.break-words")
      ?.textContent?.trim() ?? null;
  return { name, headline, location };
}

/* ── LinkedIn internal connections API (your own session) ──────── */

function csrfToken() {
  const m = document.cookie.match(/JSESSIONID="?([^";]+)"?/);
  return m ? m[1] : null;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Human-ish spacing between pages — fixed intervals look robotic. */
const jitter = () => sleep(600 + Math.floor(Math.random() * 600));

class RateLimitError extends Error {
  constructor() {
    super("LinkedIn throttled the request (429)");
  }
}

async function fetchConnectionsPage(start, count = 40) {
  const url =
    `/voyager/api/relationships/dash/connections` +
    `?decorationId=com.linkedin.voyager.dash.deco.web.mynetwork.ConnectionListWithProfile-16` +
    `&count=${count}&q=search&sortType=RECENTLY_ADDED&start=${start}`;
  const res = await fetch(url, {
    headers: {
      accept: "application/vnd.linkedin.normalized+json+2.1",
      "csrf-token": csrfToken() ?? "",
      "x-restli-protocol-version": "2.0.0",
    },
  });
  if (res.status === 429) throw new RateLimitError();
  if (res.status === 999) {
    throw new Error("LinkedIn blocked the request (999) — wait a few hours before retrying");
  }
  if (!res.ok) throw new Error(`LinkedIn API ${res.status}`);
  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("json")) {
    throw new Error("LinkedIn returned a non-JSON page (possible security challenge)");
  }
  const json = await res.json();
  const profiles = (json.included ?? [])
    .filter((e) => e.$type === "com.linkedin.voyager.dash.identity.profile.Profile")
    .map((p) => ({
      first: p.firstName ?? "",
      last: p.lastName ?? "",
      slug: p.publicIdentifier ?? null,
      headline: p.headline ?? "",
    }));
  const total = json.data?.paging?.total ?? null;
  return { profiles, total };
}

/**
 * Walk the connections list. One 429 → back off 30s and retry that page;
 * a second failure (or any error mid-walk) aborts but KEEPS what was
 * already fetched, so a cut-off sync still yields applicable updates.
 */
async function fetchAllConnections(onProgress) {
  const byKey = new Map();
  let start = 0;
  let total = null;
  let partial = false;

  while (start < CFG.MAX_CONNECTIONS) {
    let page;
    try {
      page = await fetchConnectionsPage(start);
    } catch (e) {
      if (e instanceof RateLimitError) {
        onProgress?.(byKey.size, total, "throttled — waiting 30s");
        await sleep(30_000);
        try {
          page = await fetchConnectionsPage(start);
        } catch (e2) {
          if (byKey.size === 0) throw e2;
          partial = true;
          break;
        }
      } else if (byKey.size > 0) {
        partial = true;
        break;
      } else {
        throw e;
      }
    }
    if (total === null) total = page.total;
    for (const p of page.profiles) {
      const key = p.slug ?? `${p.first}|${p.last}|${p.headline}`;
      if (!byKey.has(key)) byKey.set(key, p);
    }
    start += 40;
    onProgress?.(byKey.size, total, null);
    if (page.profiles.length === 0) break;
    if (total !== null && start >= total) break;
    await jitter();
  }

  if (total !== null && byKey.size < total && start >= CFG.MAX_CONNECTIONS) partial = true;
  return { people: [...byKey.values()], partial, fetched: byKey.size, total };
}

/* ── one-click rich profile capture ─────────────────────────────── */

const FREEMAIL = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "hotmail.com", "outlook.com",
  "live.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com",
  "msn.com", "ymail.com", "hey.com", "fastmail.com",
]);
const emailKind = (email) =>
  FREEMAIL.has(email.split("@")[1] ?? "") ? "personal" : "work";

async function voyagerGet(path) {
  const res = await fetch(path, {
    headers: {
      accept: "application/json",
      "csrf-token": csrfToken() ?? "",
      "x-restli-protocol-version": "2.0.0",
    },
  });
  if (!res.ok) throw new Error(`LinkedIn API ${res.status}`);
  const contentType = res.headers.get("content-type") ?? "";
  if (!contentType.includes("json")) throw new Error("non-JSON response");
  return res.json();
}

function positionYears(p) {
  const start = p.timePeriod?.startDate?.year ?? p.dateRange?.start?.year ?? null;
  const end = p.timePeriod?.endDate?.year ?? p.dateRange?.end?.year ?? null;
  if (!start && !end) return "";
  return `${start ?? "?"}–${end ?? "present"}`;
}
const positionIsCurrent = (p) => !(p.timePeriod?.endDate ?? p.dateRange?.end);

/**
 * Pull the full profile via LinkedIn's own endpoints: about, positions,
 * education, industry — and contact info (email/websites, usually only
 * shared between connections). The job title comes from the most recent
 * EXPERIENCE entry, never the headline (headline only as last resort).
 */
async function fetchProfileDetails(slug) {
  const enc = encodeURIComponent(slug);
  const view = await voyagerGet(`/voyager/api/identity/profiles/${enc}/profileView`);
  let contactInfo = null;
  try {
    contactInfo = await voyagerGet(`/voyager/api/identity/profiles/${enc}/profileContactInfo`);
  } catch {
    // not connected / not shared — fine
  }

  // classic envelope (profile/positionView/…) or normalized (included[])
  let profile, positions, educations;
  if (view.profile) {
    profile = view.profile;
    positions = view.positionView?.elements ?? [];
    // newer responses group positions by company
    if (positions.length === 0 && view.positionGroupView?.elements) {
      positions = view.positionGroupView.elements.flatMap((g) => g.positions ?? []);
    }
    educations = view.educationView?.elements ?? [];
  } else {
    const included = view.included ?? [];
    profile = included.find((e) => (e.$type ?? "").includes("profile.Profile")) ?? {};
    positions = included.filter((e) => (e.$type ?? "").includes("profile.Position"));
    educations = included.filter((e) => (e.$type ?? "").includes("profile.Education"));
  }

  const companyOf = (p) => p?.companyName ?? p?.company?.name ?? null;
  // most recent first, so "current" and career lines read newest → oldest
  const startKey = (p) =>
    (p.timePeriod?.startDate?.year ?? p.dateRange?.start?.year ?? 0) * 100 +
    (p.timePeriod?.startDate?.month ?? p.dateRange?.start?.month ?? 0);
  positions = [...positions].sort((a, b) => startKey(b) - startKey(a));

  const current = positions.find(positionIsCurrent) ?? positions[0] ?? null;
  const fromHeadline = parseHeadline(profile.headline ?? "");

  const careerLines = positions.slice(0, 5).map((p) => {
    const years = positionYears(p);
    return `${p.title ?? "?"} — ${companyOf(p) ?? "?"}${years ? ` (${years})` : ""}`;
  });
  const eduLines = educations.slice(0, 4).map((e) =>
    [e.schoolName ?? e.school?.name, [e.degreeName, e.fieldOfStudy].filter(Boolean).join(", ")]
      .filter(Boolean)
      .join(" — "),
  );

  const notesParts = [];
  if (profile.summary) notesParts.push(`About (LinkedIn): ${profile.summary.trim().slice(0, 700)}`);
  if (careerLines.length > 0) notesParts.push(`Experience:\n${careerLines.map((l) => `• ${l}`).join("\n")}`);
  if (eduLines.length > 0) notesParts.push(`Education:\n${eduLines.map((l) => `• ${l}`).join("\n")}`);
  const twitter = contactInfo?.twitterHandles?.[0]?.name;
  if (twitter) notesParts.push(`Twitter/X: @${twitter}`);
  notesParts.push(`Captured from LinkedIn ${new Date().toLocaleDateString()}`);

  const email = contactInfo?.emailAddress?.toLowerCase() ?? null;

  // structured extras for the contact card
  const schools = [
    ...new Set(educations.map((e) => e.schoolName ?? e.school?.name).filter(Boolean)),
  ].slice(0, 4);
  const currentCompany = companyOf(current);
  const pastCompanies = [
    ...new Set(
      positions
        .filter((p) => p !== current)
        .map(companyOf)
        .filter((c) => c && c !== currentCompany),
    ),
  ].slice(0, 5);

  const custom = {};
  if (profile.industryName) custom["Industry"] = profile.industryName;
  if (schools.length > 0) custom["School"] = schools.join(", ");
  if (pastCompanies.length > 0) custom["Past Companies"] = pastCompanies.join(", ");

  const title = current?.title ?? fromHeadline.title;
  const company = currentCompany ?? fromHeadline.company;

  const row = {
    source: "linkedin",
    first_name: profile.firstName ?? null,
    last_name: profile.lastName ?? null,
    email,
    title,
    company,
    city: profile.locationName ? profile.locationName.split(",")[0].trim() : null,
    country: profile.geoCountryName ?? null,
    website: contactInfo?.websites?.[0]?.url ?? null,
    linkedin_url: `https://www.linkedin.com/in/${slug}`,
    notes: notesParts.join("\n\n"),
    custom,
  };
  if (email) {
    if (emailKind(email) === "work") row.email_work = email;
    else row.email_personal = email;
  }
  return {
    row,
    customKeys: Object.keys(custom),
    summary: { title, company, schools, pastCompanies },
  };
}

/* own-profile detection + per-profile details cache */

let ownSlug; // undefined = unknown yet, null = couldn't determine
async function getOwnSlug() {
  if (ownSlug !== undefined) return ownSlug;
  try {
    const me = await voyagerGet("/voyager/api/me");
    ownSlug = me?.miniProfile?.publicIdentifier ?? null;
  } catch {
    ownSlug = null;
  }
  return ownSlug;
}

const detailsCache = new Map(); // slug → details | null (null = fetch failed)
async function getDetails(slug) {
  if (detailsCache.has(slug)) return detailsCache.get(slug);
  let details = null;
  try {
    details = await fetchProfileDetails(slug);
  } catch {
    // endpoint drift / privacy — page-scrape fallback still works
  }
  detailsCache.set(slug, details);
  return details;
}

/* ── sync planning ──────────────────────────────────────────────── */
// Headlines are unreliable ("Dreamer | Builder ☕"), so they're only a
// CHANGE DETECTOR: a clean "Title at Company" headline that disagrees with
// what's on file flags a candidate, and candidates get verified against the
// full profile's experience section before any update is proposed.

/** Parse the headline ONLY when it has a real "X at Y" shape; else null. */
function cleanParseHeadline(headline) {
  if (!headline) return null;
  const first = headline.split("|")[0].trim();
  const m = first.match(/^(.*?)\s+(?:at|@)\s+(.+)$/i);
  if (!m) return null;
  return { title: m[1].trim() || null, company: m[2].trim() || null };
}

function buildSyncPlan(contacts, people) {
  const nameCounts = new Map();
  for (const c of contacts) {
    const k = nameKey(c.first_name, c.last_name);
    if (k.includes(" ")) nameCounts.set(k, (nameCounts.get(k) ?? 0) + 1);
  }

  const candidates = []; // matched + headline hints a change → verify
  const news = [];
  for (const p of people) {
    const fullName = nameKey(p.first, p.last);
    let match = p.slug ? contacts.find((c) => slugFromUrl(c.linkedin_url) === p.slug) : null;
    if (!match && fullName.includes(" ") && nameCounts.get(fullName) === 1) {
      match = contacts.find((c) => nameKey(c.first_name, c.last_name) === fullName);
    }
    const clean = cleanParseHeadline(p.headline);

    if (match) {
      if (!p.slug) continue; // nothing to verify against
      const maybeChanged =
        clean &&
        ((clean.title && clean.title !== (match.title ?? "")) ||
          (clean.company && clean.company !== (match.company ?? "")));
      if (maybeChanged) {
        candidates.push({ slug: p.slug, name: `${p.first} ${p.last}`.trim(), match });
      }
    } else if (p.first || p.last) {
      // new person: only a clean headline parse may become title/company;
      // anything else is preserved as a note, not passed off as a job title
      news.push({
        row: {
          source: "linkedin",
          first_name: p.first || null,
          last_name: p.last || null,
          title: clean?.title ?? null,
          company: clean?.company ?? null,
          linkedin_url: p.slug ? `https://www.linkedin.com/in/${p.slug}` : null,
          ...(!clean && p.headline ? { notes: `LinkedIn headline: ${p.headline}` } : {}),
        },
        label: `${p.first} ${p.last}`.trim(),
        detail: clean
          ? [clean.title, clean.company].filter(Boolean).join(" · ")
          : p.headline || "",
      });
    }
  }
  return { candidates, news };
}

/** Fetch full profiles for suspected changes; diff against REAL positions. */
async function verifyCandidates(candidates, onProgress) {
  const cap = CFG.VERIFY_CAP ?? 25;
  const toVerify = candidates.slice(0, cap);
  const leftover = candidates.length - toVerify.length;
  const updates = [];
  let failed = 0;

  for (let i = 0; i < toVerify.length; i++) {
    onProgress?.(i + 1, toVerify.length);
    const cand = toVerify[i];
    const details = await getDetails(cand.slug);
    if (!details) {
      failed++;
      continue;
    }
    const { title, company } = details.summary;
    const patch = {};
    const changes = [];
    if (title && title !== (cand.match.title ?? "")) {
      patch.title = title;
      changes.push({ field: "title", from: cand.match.title, to: title });
    }
    if (company && company !== (cand.match.company ?? "")) {
      patch.company = company;
      changes.push({ field: "company", from: cand.match.company, to: company });
    }
    if (!cand.match.linkedin_url) patch.linkedin_url = `https://www.linkedin.com/in/${cand.slug}`;
    if (changes.length > 0) {
      updates.push({ id: cand.match.id, name: cand.name, changes, patch });
    }
    if (i < toVerify.length - 1) await jitter();
  }
  return { updates, leftover, failed };
}

/* ── panel UI ───────────────────────────────────────────────────── */

let panel = null;
let syncState = { phase: "idle" }; // idle | running | review | applying | done | error

function ensurePanel() {
  if (panel) return panel;
  panel = document.createElement("div");
  panel.id = "lw-panel";
  panel.innerHTML = `
    <button id="lw-toggle" title="Lightweight">L</button>
    <div id="lw-card" class="lw-hidden">
      <div class="lw-head">
        <span class="lw-logo">L</span>
        <span class="lw-title">Lightweight</span>
        <button id="lw-close" title="Collapse">×</button>
      </div>
      <div id="lw-body"></div>
    </div>`;
  document.documentElement.appendChild(panel);
  panel.querySelector("#lw-toggle").addEventListener("click", () => {
    panel.querySelector("#lw-card").classList.toggle("lw-hidden");
    void render();
  });
  panel.querySelector("#lw-close").addEventListener("click", () => {
    panel.querySelector("#lw-card").classList.add("lw-hidden");
  });
  return panel;
}

function bodyEl() {
  return ensurePanel().querySelector("#lw-body");
}

async function render() {
  // do nothing while collapsed — profile lookups only run when you can see them
  if (ensurePanel().querySelector("#lw-card").classList.contains("lw-hidden")) return;
  const el = bodyEl();
  const status = await msg({ type: "status" });
  if (!status?.ok || !status.connected) {
    el.innerHTML = `
      <p class="lw-muted">Not connected. Open Lightweight signed in, <b>refresh that tab</b>
      (tabs opened before the extension loaded aren't bridged), then reopen this panel.</p>
      <a class="lw-btn" href="${CFG.APP_URL}" target="_blank">Open Lightweight</a>
      <button class="lw-btn lw-btn-2nd" id="lw-recheck">Check again</button>`;
    el.querySelector("#lw-recheck")?.addEventListener("click", () => void render());
    return;
  }
  const slug = slugFromUrl(location.href);
  el.innerHTML = `${slug ? `<div id="lw-profile"><p class="lw-muted">Loading contact…</p></div><hr class="lw-hr">` : ""}<div id="lw-sync"></div>`;
  if (slug) void renderProfileSection(slug);
  renderSyncSection();
}

async function renderProfileSection(slug) {
  const el = bodyEl().querySelector("#lw-profile");
  if (!el) return;
  try {
    // your own profile isn't a contact
    const mySlug = await getOwnSlug();
    if (mySlug && mySlug.toLowerCase() === slug.toLowerCase()) {
      el.innerHTML = `
        <div class="lw-name">That's you 👋</div>
        <div class="lw-muted">Your own info lives in the app's My Profile page — it feeds the AI email drafts.</div>
        <a class="lw-btn lw-btn-2nd" href="${CFG.APP_URL}/profile" target="_blank">Open My Profile</a>`;
      return;
    }

    const [contacts, details] = await Promise.all([loadContacts(), getDetails(slug)]);
    const scraped = scrapeProfile();
    const match = matchContact(contacts, slug, scraped.name);
    const parsed = parseHeadline(scraped.headline);

    // real experience data first; headline parse only if the API failed
    const liveTitle = details?.summary.title ?? parsed.title;
    const liveCompany = details?.summary.company ?? parsed.company;
    const liveLine = [liveTitle, liveCompany].filter(Boolean).join(" · ");
    const extraLines = details
      ? `${details.summary.schools.length > 0 ? `<div class="lw-muted">Schools: ${esc(details.summary.schools.join(", "))}</div>` : ""}
         ${details.summary.pastCompanies.length > 0 ? `<div class="lw-muted">Previously: ${esc(details.summary.pastCompanies.join(", "))}</div>` : ""}`
      : "";

    if (match) {
      const spoke = lastSpoke(match);
      const titleChanged =
        (liveTitle && liveTitle !== (match.title ?? "")) ||
        (liveCompany && liveCompany !== (match.company ?? ""));
      el.innerHTML = `
        <div class="lw-name">${esc(scraped.name ?? `${match.first_name ?? ""} ${match.last_name ?? ""}`)}</div>
        <div class="lw-muted">On file: ${esc([match.title, match.company].filter(Boolean).join(" · ") || "no title/company")}</div>
        ${liveLine ? `<div class="lw-muted">LinkedIn now: ${esc(liveLine)}</div>` : ""}
        ${extraLines}
        <div class="lw-muted">Last spoke: <b>${relTime(spoke)}</b></div>
        ${match.notes ? `<div class="lw-notes">${esc(match.notes.slice(0, 180))}${match.notes.length > 180 ? "…" : ""}</div>` : ""}
        <a class="lw-btn lw-btn-2nd" href="${CFG.APP_URL}/contacts/${match.id}" target="_blank">Open in Lightweight</a>
        ${
          titleChanged
            ? `<button class="lw-btn" id="lw-upd">Update to “${esc(liveLine)}”</button>`
            : ""
        }
        <div class="lw-msg" id="lw-profile-msg"></div>`;
      el.querySelector("#lw-upd")?.addEventListener("click", async (e) => {
        const btn = e.target;
        btn.disabled = true;
        const patch = {};
        if (liveTitle) patch.title = liveTitle;
        if (liveCompany) patch.company = liveCompany;
        if (!match.linkedin_url) patch.linkedin_url = `https://www.linkedin.com/in/${slug}`;
        // fill blanks the profile can answer — never overwrite your data
        if (details) {
          for (const field of ["city", "country", "website"]) {
            if (details.row[field] && !match[field]) patch[field] = details.row[field];
          }
          if (details.row.email && !match.email) patch.email = details.row.email;
        }
        const res = await msg({ type: "contacts.update", id: match.id, patch });
        el.querySelector("#lw-profile-msg").textContent = res?.ok
          ? "Updated ✓"
          : `Failed: ${res?.error ?? "unknown"}`;
        btn.textContent = res?.ok ? "Updated" : "Update from profile";
        if (res?.ok) await loadContacts(true);
        else btn.disabled = false;
      });
    } else {
      el.innerHTML = `
        <div class="lw-name">${esc(scraped.name ?? "This person")}</div>
        ${liveLine ? `<div class="lw-muted">${esc(liveLine)}</div>` : `<div class="lw-muted">${esc(scraped.headline ?? "")}</div>`}
        ${extraLines}
        <div class="lw-muted">Not in your contacts yet.</div>
        <button class="lw-btn" id="lw-add">Add to Lightweight</button>
        <div class="lw-msg" id="lw-profile-msg"></div>`;
      el.querySelector("#lw-add")?.addEventListener("click", async (e) => {
        const btn = e.target;
        btn.disabled = true;
        btn.textContent = "Adding…";
        const msgEl = el.querySelector("#lw-profile-msg");

        // Rich capture already fetched for the card; page-scrape fallback
        // only when the profile endpoints failed.
        let row;
        let customKeys = [];
        if (details) {
          row = details.row;
          customKeys = details.customKeys;
        } else {
          const parts = (scraped.name ?? "").trim().split(/\s+/);
          row = {
            source: "linkedin",
            first_name: parts.slice(0, -1).join(" ") || parts[0] || null,
            last_name: parts.length > 1 ? parts[parts.length - 1] : null,
            title: parsed.title,
            company: parsed.company,
            city: scraped.location ? scraped.location.split(",")[0].trim() : null,
            linkedin_url: `https://www.linkedin.com/in/${slug}`,
          };
        }

        if (customKeys.length > 0) await msg({ type: "fielddefs.ensure", keys: customKeys });

        let res = await msg({ type: "contacts.insert", row });
        if (!res?.ok && /duplicate|unique/i.test(res?.error ?? "") && row.email) {
          // their shared email already belongs to another contact — add without it
          const { email: _e, email_work: _w, email_personal: _p, ...withoutEmail } = row;
          res = await msg({ type: "contacts.insert", row: withoutEmail });
          if (res?.ok) res.note = "email skipped (already on another contact)";
        }

        if (res?.ok) {
          const captured = [
            "name",
            row.title && "title",
            row.company && "company",
            row.city && "city",
            row.email && "email",
            row.website && "website",
            row.custom?.School && "school",
            row.custom?.Industry && "industry",
            row.notes && "about + experience → notes",
          ]
            .filter(Boolean)
            .join(", ");
          msgEl.textContent = `Added ✓ — captured: ${captured}${res.note ? ` · ${res.note}` : ""}`;
          btn.textContent = "Added";
          await loadContacts(true);
          setTimeout(() => void render(), 2500); // flip to the matched view
        } else {
          msgEl.textContent = `Failed: ${res?.error ?? "unknown"}`;
          btn.textContent = "Add to Lightweight";
          btn.disabled = false;
        }
      });
    }
  } catch (e) {
    el.innerHTML = `<p class="lw-muted">Couldn't load contact: ${esc(e.message)}</p>`;
  }
}

function renderSyncSection() {
  const el = bodyEl().querySelector("#lw-sync");
  if (!el) return;

  if (syncState.phase === "idle" || syncState.phase === "error") {
    el.innerHTML = `
      <div class="lw-sec">Connections sync</div>
      <p class="lw-muted">Walks your connections (via your own LinkedIn session), finds job changes, and updates Lightweight — with your review first.</p>
      ${syncState.phase === "error" ? `<p class="lw-err">${esc(syncState.error)}<br>Fallback: LinkedIn export → app Import → LinkedIn.</p>` : ""}
      <button class="lw-btn" id="lw-sync-btn">Sync connections</button>`;
    el.querySelector("#lw-sync-btn").addEventListener("click", () => void runSync(false));
  } else if (syncState.phase === "cooldown") {
    el.innerHTML = `
      <div class="lw-sec">Connections sync</div>
      <p class="lw-muted">Already synced ${relTime(new Date(syncState.lastSyncAt).toISOString())}. Job changes don't move that fast — but you can run it anyway.</p>
      <button class="lw-btn" id="lw-sync-force">Run anyway</button>
      <button class="lw-btn lw-btn-2nd" id="lw-sync-cancel">Never mind</button>`;
    el.querySelector("#lw-sync-force").addEventListener("click", () => void runSync(true));
    el.querySelector("#lw-sync-cancel").addEventListener("click", () => {
      syncState = { phase: "idle" };
      renderSyncSection();
    });
  } else if (syncState.phase === "running") {
    el.innerHTML = `
      <div class="lw-sec">Connections sync</div>
      <p class="lw-muted">Reading your connections… ${syncState.done ?? 0}${syncState.total ? ` / ${syncState.total}` : ""}</p>
      ${syncState.note ? `<p class="lw-err">${esc(syncState.note)}</p>` : ""}`;
  } else if (syncState.phase === "review" || syncState.phase === "applying") {
    const { updates, news } = syncState;
    el.innerHTML = `
      <div class="lw-sec">Review changes</div>
      ${
        syncState.partial
          ? `<p class="lw-err">Partial sync — read ${syncState.fetched}${syncState.total ? ` of ${syncState.total}` : ""} connections before LinkedIn cut it off. Apply what's below and run again in a few hours.</p>`
          : ""
      }
      ${
        (syncState.candidateCount ?? 0) > 0
          ? `<p class="lw-muted">${syncState.candidateCount} suspected change${syncState.candidateCount === 1 ? "" : "s"} verified against full profiles — updates below come from real experience data, not headlines.${syncState.verifyLeftover ? ` ${syncState.verifyLeftover} still unverified (per-run cap) — run again later.` : ""}${syncState.verifyFailed ? ` ${syncState.verifyFailed} profile${syncState.verifyFailed === 1 ? "" : "s"} couldn't be read.` : ""}</p>`
          : ""
      }
      ${
        updates.length === 0
          ? `<p class="lw-muted">No job changes detected — everyone's title/company already matches.</p>`
          : `<div class="lw-list">${updates
              .map(
                (u, i) => `
        <label class="lw-row">
          <input type="checkbox" data-upd="${i}" checked>
          <span><b>${esc(u.name)}</b><br>
          ${u.changes.map((ch) => `<span class="lw-muted">${esc(ch.field)}:</span> ${esc(ch.from ?? "—")} → <b>${esc(ch.to)}</b>`).join("<br>")}</span>
        </label>`,
              )
              .join("")}</div>`
      }
      ${
        news.length > 0
          ? `<div class="lw-sec" style="margin-top:8px">New people (${news.length})
               <button class="lw-mini" id="lw-news-all">all</button><button class="lw-mini" id="lw-news-none">none</button>
             </div>
             <div class="lw-list">${news
               .slice(0, 100)
               .map(
                 (n, i) => `
        <label class="lw-row">
          <input type="checkbox" data-new="${i}">
          <span><b>${esc(n.label)}</b>${n.detail ? `<br><span class="lw-muted">${esc(n.detail)}</span>` : ""}</span>
        </label>`,
               )
               .join("")}${news.length > 100 ? `<p class="lw-muted">…and ${news.length - 100} more (run again after adding).</p>` : ""}</div>`
          : ""
      }
      <button class="lw-btn" id="lw-apply" ${syncState.phase === "applying" ? "disabled" : ""}>
        ${syncState.phase === "applying" ? "Applying…" : "Apply selected"}
      </button>
      <button class="lw-btn lw-btn-2nd" id="lw-cancel">Cancel</button>`;
    el.querySelector("#lw-news-all")?.addEventListener("click", () =>
      el.querySelectorAll("input[data-new]").forEach((i) => (i.checked = true)),
    );
    el.querySelector("#lw-news-none")?.addEventListener("click", () =>
      el.querySelectorAll("input[data-new]").forEach((i) => (i.checked = false)),
    );
    el.querySelector("#lw-cancel").addEventListener("click", () => {
      syncState = { phase: "idle" };
      renderSyncSection();
    });
    el.querySelector("#lw-apply").addEventListener("click", () => void applySync(el));
  } else if (syncState.phase === "done") {
    el.innerHTML = `
      <div class="lw-sec">Connections sync</div>
      <p><b>${syncState.updated}</b> updated · <b>${syncState.added}</b> added${syncState.failed ? ` · <span class="lw-err">${syncState.failed} failed</span>` : ""}.</p>
      <button class="lw-btn lw-btn-2nd" id="lw-again">Done</button>`;
    el.querySelector("#lw-again").addEventListener("click", () => {
      syncState = { phase: "idle" };
      renderSyncSection();
    });
  }
}

async function runSync(force = false) {
  try {
    // Cooldown: re-walking the whole network more than a few times a day
    // buys nothing and looks bot-like. Override available, but explicit.
    if (!force) {
      const { lastSyncAt } = await chrome.storage.local.get("lastSyncAt");
      const cooldownMs = (CFG.SYNC_COOLDOWN_HOURS ?? 8) * 3600_000;
      if (lastSyncAt && Date.now() - lastSyncAt < cooldownMs) {
        syncState = { phase: "cooldown", lastSyncAt };
        renderSyncSection();
        return;
      }
    }

    syncState = { phase: "running", done: 0, total: null, note: null };
    renderSyncSection();
    const [contacts, result] = await Promise.all([
      loadContacts(true),
      fetchAllConnections((done, total, note) => {
        syncState.done = done;
        syncState.total = total;
        syncState.note = note;
        renderSyncSection();
      }),
    ]);
    await chrome.storage.local.set({ lastSyncAt: Date.now() });

    // stage 2: verify suspected job changes against real experience data
    const plan = buildSyncPlan(contacts, result.people);
    const verified = await verifyCandidates(plan.candidates, (done, total) => {
      syncState.note = `verifying ${done}/${total} suspected job changes against full profiles…`;
      renderSyncSection();
    });

    syncState = {
      phase: "review",
      updates: verified.updates,
      news: plan.news,
      partial: result.partial,
      fetched: result.fetched,
      total: result.total,
      candidateCount: plan.candidates.length,
      verifyLeftover: verified.leftover,
      verifyFailed: verified.failed,
    };
  } catch (e) {
    syncState = { phase: "error", error: e.message };
  }
  renderSyncSection();
}

async function applySync(el) {
  const { updates, news } = syncState;
  const pickedUpdates = [...el.querySelectorAll("input[data-upd]:checked")].map(
    (i) => updates[Number(i.dataset.upd)],
  );
  const pickedNews = [...el.querySelectorAll("input[data-new]:checked")].map(
    (i) => news[Number(i.dataset.new)],
  );
  syncState.phase = "applying";
  renderSyncSection();

  let updated = 0;
  let added = 0;
  let failed = 0;
  for (const u of pickedUpdates) {
    const res = await msg({ type: "contacts.update", id: u.id, patch: u.patch });
    if (res?.ok) updated++;
    else failed++;
  }
  for (const n of pickedNews) {
    const res = await msg({ type: "contacts.insert", row: n.row });
    if (res?.ok) added++;
    else failed++;
  }
  await loadContacts(true);
  syncState = { phase: "done", updated, added, failed };
  renderSyncSection();
}

/* ── boot + SPA navigation ──────────────────────────────────────── */

let lastHref = null;
function tick() {
  if (location.href !== lastHref) {
    lastHref = location.href;
    ensurePanel();
    // profile scrape needs the new page to settle
    setTimeout(() => void render(), 800);
  }
}
setInterval(tick, 600);
tick();
