/** Exchange a stored refresh token for a short-lived Gmail access token. */
export async function getAccessToken(refreshToken: string): Promise<string> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: Deno.env.get("GOOGLE_CLIENT_ID")!,
      client_secret: Deno.env.get("GOOGLE_CLIENT_SECRET")!,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) {
    throw new Error(`Google token refresh failed (${res.status}): ${await res.text()}`);
  }
  const data = await res.json();
  return data.access_token as string;
}

function base64url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** RFC 2047 encoded-word so non-ASCII subjects survive transport. */
function encodeSubject(subject: string): string {
  // deno-lint-ignore no-control-regex
  if (/^[\x00-\x7F]*$/.test(subject)) return subject;
  const bytes = new TextEncoder().encode(subject);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return `=?UTF-8?B?${btoa(binary)}?=`;
}

export interface SendResult {
  id: string;
  threadId: string;
}

export type ReplyCheck = "replied" | "no_reply" | "unknown";

/**
 * Has this address emailed the user since `sinceIso`? (follow-up reply check)
 * "unknown" means the check itself failed — callers must NOT send in that
 * case; deferring to the next run beats following up on someone who answered.
 */
export async function checkReplied(
  accessToken: string,
  fromEmail: string,
  sinceIso: string,
): Promise<ReplyCheck> {
  try {
    const afterTs = Math.floor(new Date(sinceIso).getTime() / 1000);
    const q = encodeURIComponent(`from:${fromEmail} after:${afterTs}`);
    const res = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${q}&maxResults=1`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!res.ok) return "unknown";
    const data = await res.json();
    return ((data.messages ?? []) as unknown[]).length > 0 ? "replied" : "no_reply";
  } catch {
    return "unknown";
  }
}

/** Send a plain-text email through the Gmail API as the token's owner. */
export async function sendGmail(
  accessToken: string,
  opts: { to: string; subject: string; body: string },
): Promise<SendResult> {
  const message = [
    `To: ${opts.to}`,
    `Subject: ${encodeSubject(opts.subject)}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "MIME-Version: 1.0",
    "",
    opts.body,
  ].join("\r\n");

  const res = await fetch(
    "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ raw: base64url(message) }),
    },
  );
  if (!res.ok) {
    throw new Error(`Gmail send failed (${res.status}): ${await res.text()}`);
  }
  return (await res.json()) as SendResult;
}
