// process-campaigns — sends every due drip email (initial + follow-ups),
// then marks finished campaigns as completed. Two entry modes:
//   • pg_cron (hourly): x-cron-secret header → all users
//   • the UI ("Process due now" button): user JWT → that user only
//
// Sequences: after a send, if the campaign has another follow-up, the
// recipient is rescheduled (stage+1) at a random time inside the campaign's
// send window, in the recipient's timezone. Follow-ups are skipped
// automatically when the person has replied since the previous send.
import { handleOptions, json } from "../_shared/cors.ts";
import { adminClient, getUser } from "../_shared/supabase.ts";
import { checkReplied, getAccessToken, sendGmail } from "../_shared/google.ts";
import { renderTemplate, templateVars } from "../_shared/template.ts";
import { scheduleFollowUp } from "../_shared/schedule.ts";

const BATCH_LIMIT = 25;

interface FollowUp {
  subject: string;
  body: string;
  days_after: number;
}

Deno.serve(async (req) => {
  const options = handleOptions(req);
  if (options) return options;

  const cronSecret = Deno.env.get("CRON_SECRET");
  const isCron = !!cronSecret && req.headers.get("x-cron-secret") === cronSecret;

  let onlyUserId: string | null = null;
  if (!isCron) {
    const user = await getUser(req);
    if (!user) return json({ error: "Unauthorized" }, 401);
    onlyUserId = user.id;
  }

  const db = adminClient();

  let query = db
    .from("campaign_recipients")
    .select("*, campaign:campaigns!inner(*), contact:contacts(*)")
    .eq("status", "pending")
    .eq("campaign.status", "active")
    .lte("scheduled_at", new Date().toISOString())
    .order("scheduled_at", { ascending: true })
    .limit(BATCH_LIMIT);
  if (onlyUserId) query = query.eq("user_id", onlyUserId);

  const { data: due, error } = await query;
  if (error) return json({ error: error.message }, 500);

  const accessTokens = new Map<string, string>(); // user_id → gmail access token
  const profiles = new Map<string, unknown>();
  let sent = 0;
  let failed = 0;
  let skipped = 0;
  let deferred = 0;

  for (const r of due ?? []) {
    const fail = async (message: string) => {
      failed++;
      await db.from("campaign_recipients")
        .update({ status: "failed", error: message.slice(0, 500) })
        .eq("id", r.id);
    };

    if (!r.contact?.email) {
      await fail("Contact has no email address");
      continue;
    }

    try {
      if (!accessTokens.has(r.user_id)) {
        const { data: tokenRow } = await db.from("google_tokens")
          .select("refresh_token").eq("user_id", r.user_id).maybeSingle();
        if (!tokenRow) throw new Error("Gmail not connected for this user");
        accessTokens.set(r.user_id, await getAccessToken(tokenRow.refresh_token));
      }
      if (!profiles.has(r.user_id)) {
        const { data: profile } = await db.from("profiles")
          .select("*").eq("id", r.user_id).maybeSingle();
        profiles.set(r.user_id, profile);
      }
      const accessToken = accessTokens.get(r.user_id)!;

      const stage: number = r.stage ?? 0;
      const followUps = ((r.campaign.follow_ups ?? []) as FollowUp[]);

      // Follow-ups only go out when they have NOT responded.
      if (stage > 0 && r.sent_at) {
        const replied = await checkReplied(accessToken, r.contact.email, r.sent_at);
        if (replied === "replied") {
          skipped++;
          await db.from("campaign_recipients")
            .update({ status: "skipped", error: "They replied — follow-up not needed" })
            .eq("id", r.id);
          continue;
        }
        if (replied === "unknown") {
          // Couldn't verify — do NOT risk following up on someone who
          // answered. Leave the row pending; the next run retries.
          deferred++;
          continue;
        }
      }

      // Pick this stage's template: initial uses per-recipient overrides,
      // follow-ups use the campaign's follow-up templates.
      let subjectTpl: string;
      let bodyTpl: string;
      if (stage === 0) {
        subjectTpl = r.subject ?? r.campaign.subject;
        bodyTpl = r.body ?? r.campaign.body;
      } else {
        const fu = followUps[stage - 1];
        if (!fu) throw new Error(`No follow-up template for stage ${stage}`);
        subjectTpl = fu.subject;
        bodyTpl = fu.body;
      }

      const vars = {
        ...templateVars(r.contact, profiles.get(r.user_id)),
        ...((r.merge_vars ?? {}) as Record<string, string>),
      };
      const subject = renderTemplate(subjectTpl, vars);
      const bodyText = renderTemplate(bodyTpl, vars);

      const result = await sendGmail(accessToken, {
        to: r.contact.email,
        subject,
        body: bodyText,
      });

      const now = new Date().toISOString();
      const nextFollowUp = followUps[stage]; // follow_ups[0] follows stage 0
      if (nextFollowUp) {
        // reschedule this recipient for the next email in the sequence
        const tz = r.timezone ?? r.campaign.owner_timezone ?? null;
        await db.from("campaign_recipients").update({
          status: "pending",
          stage: stage + 1,
          sent_at: now,
          error: null,
          scheduled_at: scheduleFollowUp(
            nextFollowUp.days_after,
            r.campaign.send_window_start ?? 540,
            r.campaign.send_window_end ?? 660,
            tz,
          ),
        }).eq("id", r.id);
      } else {
        await db.from("campaign_recipients")
          .update({ status: "sent", sent_at: now, error: null })
          .eq("id", r.id);
      }

      await db.from("email_log").insert({
        user_id: r.user_id,
        contact_id: r.contact_id,
        campaign_id: r.campaign_id,
        to_email: r.contact.email,
        subject,
        snippet: bodyText.slice(0, 200),
        gmail_message_id: result.id,
      });
      await db.from("contacts")
        .update({ last_contacted_at: now, last_email_at: now })
        .eq("id", r.contact_id);
      sent++;
    } catch (err) {
      await fail(String(err instanceof Error ? err.message : err));
    }
  }

  // Mark active campaigns with no remaining pending recipients as completed
  let activeQuery = db.from("campaigns").select("id").eq("status", "active");
  if (onlyUserId) activeQuery = activeQuery.eq("user_id", onlyUserId);
  const { data: active } = await activeQuery;
  for (const c of active ?? []) {
    const { count } = await db.from("campaign_recipients")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", c.id).eq("status", "pending");
    if ((count ?? 0) === 0) {
      await db.from("campaigns").update({ status: "completed" }).eq("id", c.id);
    }
  }

  return json({ ok: true, processed: (due ?? []).length, sent, failed, skipped, deferred });
});
