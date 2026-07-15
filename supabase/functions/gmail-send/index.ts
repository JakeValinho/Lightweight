// gmail-send — sends one email through the caller's Gmail account.
// Used by the Compose UI; drip sends go through process-campaigns.
import { handleOptions, json } from "../_shared/cors.ts";
import { adminClient, getUser } from "../_shared/supabase.ts";
import { getAccessToken, sendGmail } from "../_shared/google.ts";

Deno.serve(async (req) => {
  const options = handleOptions(req);
  if (options) return options;

  const user = await getUser(req);
  if (!user) return json({ error: "Unauthorized" }, 401);

  let body: { to?: string; subject?: string; body?: string; contact_id?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }
  if (!body.to || !body.subject || !body.body) {
    return json({ error: "to, subject and body are required" }, 400);
  }

  const db = adminClient();

  const { data: tokenRow } = await db
    .from("google_tokens")
    .select("refresh_token")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!tokenRow) {
    return json(
      { error: "Gmail is not connected. Sign in with Google again from Settings.", code: "no_google_token" },
      400,
    );
  }

  try {
    const accessToken = await getAccessToken(tokenRow.refresh_token);
    const result = await sendGmail(accessToken, {
      to: body.to,
      subject: body.subject,
      body: body.body,
    });

    await db.from("email_log").insert({
      user_id: user.id,
      contact_id: body.contact_id ?? null,
      to_email: body.to,
      subject: body.subject,
      snippet: body.body.slice(0, 200),
      gmail_message_id: result.id,
    });

    if (body.contact_id) {
      const now = new Date().toISOString();
      await db
        .from("contacts")
        .update({ last_contacted_at: now, last_email_at: now })
        .eq("id", body.contact_id)
        .eq("user_id", user.id);
    }

    return json({ ok: true, gmail_message_id: result.id });
  } catch (err) {
    return json({ error: String(err instanceof Error ? err.message : err) }, 502);
  }
});
