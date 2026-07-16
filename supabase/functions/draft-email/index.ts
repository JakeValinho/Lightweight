// draft-email — asks Claude to draft a personalized networking email
// using the sender's profile (personal section) + the contact's details.
import { handleOptions, json } from "../_shared/cors.ts";
import { adminClient, getUser } from "../_shared/supabase.ts";

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const MODEL = "claude-opus-4-8";

Deno.serve(async (req) => {
  const options = handleOptions(req);
  if (options) return options;

  const user = await getUser(req);
  if (!user) return json({ error: "Unauthorized" }, 401);

  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) return json({ error: "ANTHROPIC_API_KEY is not configured" }, 500);

  let body: { contact_id?: string; intent?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body" }, 400);
  }
  if (!body.contact_id || !body.intent) {
    return json({ error: "contact_id and intent are required" }, 400);
  }

  const db = adminClient();

  const [{ data: contact }, { data: profile }, { data: history }] = await Promise.all([
    db.from("contacts").select("*").eq("id", body.contact_id).eq("user_id", user.id).maybeSingle(),
    db.from("profiles").select("*").eq("id", user.id).maybeSingle(),
    db.from("email_log").select("subject, sent_at").eq("user_id", user.id)
      .eq("contact_id", body.contact_id).order("sent_at", { ascending: false }).limit(5),
  ]);
  if (!contact) return json({ error: "Contact not found" }, 404);

  const contactLines = [
    `Name: ${[contact.first_name, contact.last_name].filter(Boolean).join(" ") || "(unknown)"}`,
    contact.title && `Title: ${contact.title}`,
    contact.company && `Company: ${contact.company}`,
    contact.city && `City: ${contact.city}`,
    contact.notes && `My notes on them: ${contact.notes}`,
    Object.keys(contact.custom ?? {}).length > 0 &&
      `Other details: ${JSON.stringify(contact.custom)}`,
    contact.last_contacted_at &&
      `Last contacted: ${new Date(contact.last_contacted_at).toDateString()}`,
  ].filter(Boolean).join("\n");

  const senderLines = [
    profile?.full_name && `Name: ${profile.full_name}`,
    profile?.location && `Location: ${profile.location}`,
    profile?.languages && `Languages spoken: ${profile.languages}`,
    profile?.cities_lived && `Cities lived in: ${profile.cities_lived}`,
    profile?.education && `Education: ${profile.education}`,
    profile?.work_history && `Work history: ${profile.work_history}`,
    profile?.bio && `Background: ${profile.bio}`,
    profile?.goals && `Current goals: ${profile.goals}`,
  ].filter(Boolean).join("\n") || "(no profile details provided)";

  const historyLines = (history ?? [])
    .map((h) => `- "${h.subject}" (${new Date(h.sent_at).toDateString()})`)
    .join("\n");

  const system = [
    "You draft short, natural networking emails on behalf of the sender.",
    "Rules: sound like a real person, not a template; be specific to the recipient;",
    "keep it under 150 words; one clear ask; no flattery padding; no buzzwords.",
    "Do not invent facts about either person — only use what is provided.",
    profile?.writing_style ? `Sender's style preferences: ${profile.writing_style}` : "",
    profile?.signature ? `End the body with this signature:\n${profile.signature}` : "",
  ].filter(Boolean).join("\n");

  const userPrompt = [
    `ABOUT THE SENDER (me):\n${senderLines}`,
    `ABOUT THE RECIPIENT:\n${contactLines}`,
    historyLines ? `EMAILS I ALREADY SENT THEM:\n${historyLines}` : "",
    `WHAT I WANT FROM THIS EMAIL:\n${body.intent}`,
    "Draft the email now.",
  ].filter(Boolean).join("\n\n");

  try {
    const res = await fetch(ANTHROPIC_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 4096,
        thinking: { type: "adaptive" },
        system,
        messages: [{ role: "user", content: userPrompt }],
        output_config: {
          format: {
            type: "json_schema",
            schema: {
              type: "object",
              properties: {
                subject: { type: "string", description: "Email subject line" },
                body: { type: "string", description: "Plain-text email body" },
              },
              required: ["subject", "body"],
              additionalProperties: false,
            },
          },
        },
      }),
    });

    if (!res.ok) {
      return json({ error: `Anthropic API error (${res.status}): ${await res.text()}` }, 502);
    }

    const data = await res.json();
    if (data.stop_reason === "refusal") {
      return json({ error: "The model declined to draft this email." }, 422);
    }
    // deno-lint-ignore no-explicit-any
    const text = (data.content as any[]).find((b) => b.type === "text")?.text;
    if (!text) return json({ error: "Empty response from model" }, 502);

    const draft = JSON.parse(text) as { subject: string; body: string };
    return json({ subject: draft.subject, body: draft.body });
  } catch (err) {
    return json({ error: String(err instanceof Error ? err.message : err) }, 502);
  }
});
