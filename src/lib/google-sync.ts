// Client-side Gmail + Google Calendar scanning using the login token.
// Powers: contact discovery from real conversations, and "last spoke"
// activity sync (last email either direction, last meeting together).
import type { Session } from "@supabase/supabase-js";
import { extractMessageText, parseSignature, type SignatureInfo } from "./signature";
import { supabase } from "./supabase";
import type { Contact } from "./types";

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const CALENDAR = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

/** Thrown when the Google token is missing/expired/lacking scopes → re-sign-in. */
export class ReauthError extends Error {
  constructor() {
    super(
      "Google access has expired or is missing permissions — sign in with Google again, then retry.",
    );
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function gfetch(token: string, url: string, attempt = 0): Promise<any> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 429 && attempt < 3) {
    // rate-limited on big scans — back off and retry
    await sleep(1500 * (attempt + 1));
    return gfetch(token, url, attempt + 1);
  }
  if (res.status === 401 || res.status === 403) throw new ReauthError();
  if (!res.ok) throw new Error(`Google API error (${res.status})`);
  return res.json();
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await fn(items[i]);
      }
    }),
  );
  return results;
}

/* ── Address parsing & automation filtering ─────────────────────── */

interface ParsedAddress {
  email: string;
  name: string | null;
}

/** Parse an RFC 2822 address header: `"Doe, Jane" <j@x.com>, bob@y.com` */
export function parseAddresses(header: string | undefined): ParsedAddress[] {
  if (!header) return [];
  const out: ParsedAddress[] = [];
  // split on commas that are not inside double quotes
  const parts = header.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  for (const part of parts) {
    const angled = part.match(/<([^>]+)>/);
    if (angled) {
      const email = angled[1].trim().toLowerCase();
      if (!email.includes("@")) continue;
      const name = part.slice(0, angled.index).replace(/["']/g, "").trim() || null;
      out.push({ email, name });
    } else {
      const bare = part.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/);
      if (bare) out.push({ email: bare[0].toLowerCase(), name: null });
    }
  }
  return out;
}

const AUTOMATION_RE =
  /(^|[._+-])(no-?reply|do-?not-?reply|donotreply|reply|mailer-?daemon|postmaster|bounces?|notifications?|notify|alerts?|newsletters?|news|digest|updates?|receipts?|billing|invoices?|automated|feedback|surveys?|marketing|promotions?|campaigns?|hello|support|help|info|contact|team|sales|admin|jobs|careers|recruiting|security|accounts?|service|orders?|shipping|confirm(ation)?s?|verify|verification|password|onboarding|calendar-?(notification|server)|unsub(scribe)?|questions?|about|staff|office|enquiries|inquiries)([._+-]|$)/i;

// Whole services that only ever send relay/robot mail: craigslist reply
// addresses live at <word>.craigslist.org (sale., reply., hous., …) on any
// country TLD; FollowUpThen reminders come from followupthen.com / fut.io.
const BLOCKED_DOMAIN_RE =
  /(^|\.)craigslist\.[a-z.]{2,6}$|(^|\.)followupthen\.com$|(^|\.)fut\.io$/i;

/** Heuristic: is this an automated sender rather than a person? */
export function looksAutomated(email: string): boolean {
  const [local, domain] = email.split("@");
  if (!local || !domain) return true;
  if (local.length > 40) return true; // bounce hashes etc.
  if (AUTOMATION_RE.test(local)) return true;
  if (BLOCKED_DOMAIN_RE.test(domain)) return true;
  if (
    /^(email|mail|mailer|smtp|mta|bounces?|notifications?|reply|replies|unsub(scribe)?|followup|lists?)\./i.test(
      domain,
    )
  )
    return true;
  return false;
}

/* ── Gmail scan ─────────────────────────────────────────────────── */

export interface GmailPerson {
  email: string;
  name: string | null;
  sentTo: number; // messages you sent them — the "real conversation" signal
  receivedFrom: number;
  lastDate: string; // ISO, latest message either direction
  /** id of the newest message FROM them — used to read their signature */
  lastReceivedId: string | null;
  lastReceivedAt?: string; // internal: recency compare for lastReceivedId
}

export interface ScanProgress {
  done: number;
  total: number;
}

async function listMessageIds(token: string, q: string, max: number): Promise<string[]> {
  const ids: string[] = [];
  let pageToken: string | undefined;
  while (ids.length < max) {
    const params = new URLSearchParams({
      q,
      maxResults: String(Math.min(100, max - ids.length)),
    });
    if (pageToken) params.set("pageToken", pageToken);
    const data = await gfetch(token, `${GMAIL}/messages?${params}`);
    const batch = (data.messages ?? []) as { id: string }[];
    ids.push(...batch.map((m) => m.id));
    pageToken = data.nextPageToken;
    if (!pageToken || batch.length === 0) break;
  }
  return ids;
}

/**
 * Scan recent mail and aggregate the *people* in it.
 * - Sent mail: everyone you addressed (excludes newsletters/spam by construction).
 * - Inbox mail: senders, excluding promotions/social/updates/forums categories
 *   and automated addresses.
 */
export async function scanGmail(
  token: string,
  selfEmail: string,
  opts: { sentMax?: number; inboxMax?: number; after?: Date | null } = {},
  onProgress?: (p: ScanProgress) => void,
): Promise<Map<string, GmailPerson>> {
  const { sentMax = 300, inboxMax = 300, after = null } = opts;
  const self = selfEmail.toLowerCase();

  // Gmail search takes dates as YYYY/M/D
  const afterQ = after
    ? ` after:${after.getFullYear()}/${after.getMonth() + 1}/${after.getDate()}`
    : "";

  const [sentIds, inboxIds] = await Promise.all([
    listMessageIds(token, `in:sent${afterQ}`, sentMax),
    listMessageIds(
      token,
      `in:inbox -category:promotions -category:social -category:updates -category:forums${afterQ}`,
      inboxMax,
    ),
  ]);

  const total = sentIds.length + inboxIds.length;
  let done = 0;
  const agg = new Map<string, GmailPerson>();

  const bump = (
    addr: ParsedAddress,
    direction: "sent" | "received",
    dateIso: string,
    msgId?: string,
  ) => {
    const email = addr.email;
    if (!email || email === self || looksAutomated(email)) return;
    let p = agg.get(email);
    if (!p) {
      p = {
        email,
        name: addr.name,
        sentTo: 0,
        receivedFrom: 0,
        lastDate: dateIso,
        lastReceivedId: null,
      };
      agg.set(email, p);
    }
    if (direction === "sent") p.sentTo++;
    else {
      p.receivedFrom++;
      if (msgId && (!p.lastReceivedAt || dateIso > p.lastReceivedAt)) {
        p.lastReceivedId = msgId;
        p.lastReceivedAt = dateIso;
      }
    }
    if (!p.name && addr.name) p.name = addr.name;
    if (dateIso > p.lastDate) p.lastDate = dateIso;
  };

  const fetchMeta = async (id: string, direction: "sent" | "received") => {
    const m = await gfetch(
      token,
      `${GMAIL}/messages/${id}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc`,
    );
    const headers = new Map<string, string>(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ((m.payload?.headers ?? []) as any[]).map((h) => [String(h.name).toLowerCase(), h.value]),
    );
    const dateIso = new Date(Number(m.internalDate)).toISOString();
    if (direction === "sent") {
      for (const a of parseAddresses(headers.get("to"))) bump(a, "sent", dateIso);
      for (const a of parseAddresses(headers.get("cc"))) bump(a, "sent", dateIso);
    } else {
      for (const a of parseAddresses(headers.get("from"))) bump(a, "received", dateIso, id);
    }
    done++;
    onProgress?.({ done, total });
  };

  await mapLimit(sentIds, 8, (id) => fetchMeta(id, "sent"));
  await mapLimit(inboxIds, 8, (id) => fetchMeta(id, "received"));
  return agg;
}

/* ── Signature harvesting (phones + location from message bodies) ── */

/**
 * Read the newest message from each person and parse the signature block.
 * Best-effort: individual failures are skipped, `cap` bounds the extra
 * API calls. Returns email → parsed info for signatures that had data.
 */
export async function fetchSignatures(
  token: string,
  targets: { email: string; messageId: string }[],
  cap = 80,
): Promise<Map<string, SignatureInfo>> {
  const out = new Map<string, SignatureInfo>();
  await mapLimit(targets.slice(0, cap), 5, async (t) => {
    try {
      const m = await gfetch(token, `${GMAIL}/messages/${t.messageId}?format=full`);
      const text = extractMessageText(m.payload);
      const info = text ? parseSignature(text) : null;
      if (info) out.set(t.email, info);
    } catch {
      // one unreadable message shouldn't sink the batch
    }
  });
  return out;
}

/* ── Per-contact email history (live from Gmail) ────────────────── */

export interface GmailHistoryItem {
  id: string;
  subject: string;
  direction: "sent" | "received";
  date: string; // ISO
}

/** Recent messages between you and one address, newest first. */
export async function fetchEmailHistory(
  token: string,
  contactEmail: string,
  max = 12,
): Promise<GmailHistoryItem[]> {
  const email = contactEmail.toLowerCase();
  const ids = await listMessageIds(token, `from:${email} OR to:${email}`, max);
  const items = await mapLimit(ids, 5, async (id) => {
    const m = await gfetch(
      token,
      `${GMAIL}/messages/${id}?format=metadata&metadataHeaders=Subject`,
    );
    const headers = new Map<string, string>(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ((m.payload?.headers ?? []) as any[]).map((h) => [String(h.name).toLowerCase(), h.value]),
    );
    return {
      id,
      subject: headers.get("subject")?.trim() || "(no subject)",
      direction: ((m.labelIds ?? []) as string[]).includes("SENT")
        ? ("sent" as const)
        : ("received" as const),
      date: new Date(Number(m.internalDate)).toISOString(),
    };
  });
  return items.sort((a, b) => b.date.localeCompare(a.date));
}

/* ── Calendar scan ──────────────────────────────────────────────── */

/** email → ISO date of the most recent past event you both attended. */
export async function scanCalendar(
  token: string,
  selfEmail: string,
  monthsBack = 18,
): Promise<Map<string, string>> {
  const self = selfEmail.toLowerCase();
  const nowIso = new Date().toISOString();
  const timeMin = new Date(Date.now() - monthsBack * 30 * 86400000).toISOString();
  const last = new Map<string, string>();

  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      timeMin,
      timeMax: nowIso,
      singleEvents: "true",
      maxResults: "250",
      orderBy: "startTime",
    });
    if (pageToken) params.set("pageToken", pageToken);
    const data = await gfetch(token, `${CALENDAR}?${params}`);
    for (const ev of data.items ?? []) {
      if (ev.status === "cancelled") continue;
      const start: string | null =
        ev.start?.dateTime ?? (ev.start?.date ? `${ev.start.date}T12:00:00Z` : null);
      if (!start || start > nowIso) continue;
      for (const a of ev.attendees ?? []) {
        const email = a.email?.toLowerCase();
        if (!email || email === self || a.responseStatus === "declined") continue;
        const prev = last.get(email);
        if (!prev || prev < start) last.set(email, start);
      }
    }
    pageToken = data.nextPageToken;
  } while (pageToken);

  return last;
}

/* ── Calendar people discovery (import attendees as contacts) ───── */

export interface CalendarPerson {
  email: string;
  name: string | null;
  meetings: number;
  lastMeeting: string; // ISO
}

/** Everyone you've had calendar events with, filtered to real humans. */
export async function scanCalendarPeople(
  token: string,
  selfEmail: string,
  monthsBack: number | null, // null = all time (capped at 10 years)
): Promise<Map<string, CalendarPerson>> {
  const self = selfEmail.toLowerCase();
  const nowIso = new Date().toISOString();
  const months = monthsBack ?? 120;
  const timeMin = new Date(Date.now() - months * 30 * 86400000).toISOString();
  const people = new Map<string, CalendarPerson>();

  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      timeMin,
      timeMax: nowIso,
      singleEvents: "true",
      maxResults: "250",
      orderBy: "startTime",
    });
    if (pageToken) params.set("pageToken", pageToken);
    const data = await gfetch(token, `${CALENDAR}?${params}`);
    for (const ev of data.items ?? []) {
      if (ev.status === "cancelled") continue;
      const start: string | null =
        ev.start?.dateTime ?? (ev.start?.date ? `${ev.start.date}T12:00:00Z` : null);
      if (!start || start > nowIso) continue;
      for (const a of ev.attendees ?? []) {
        const email = a.email?.toLowerCase();
        if (!email || email === self) continue;
        if (a.resource === true) continue; // meeting rooms etc.
        if (/@(resource|group)\.calendar\.google\.com$/.test(email)) continue;
        if (looksAutomated(email)) continue;
        if (a.responseStatus === "declined") continue;
        let p = people.get(email);
        if (!p) {
          p = { email, name: a.displayName ?? null, meetings: 0, lastMeeting: start };
          people.set(email, p);
        }
        p.meetings++;
        if (!p.name && a.displayName) p.name = a.displayName;
        if (start > p.lastMeeting) p.lastMeeting = start;
      }
    }
    pageToken = data.nextPageToken;
  } while (pageToken);

  return people;
}

/* ── Applying results to the database ───────────────────────────── */

export async function applyActivity(
  contacts: Contact[],
  gmail: Map<string, GmailPerson> | null,
  meetings: Map<string, string> | null,
): Promise<{ emailsUpdated: number; meetingsUpdated: number }> {
  let emailsUpdated = 0;
  let meetingsUpdated = 0;
  const tasks: (() => Promise<unknown>)[] = [];

  for (const c of contacts) {
    const email = c.email?.toLowerCase();
    if (!email) continue;
    const patch: Record<string, string | boolean> = {};
    const g = gmail?.get(email);
    if (g && (!c.last_email_at || c.last_email_at < g.lastDate)) {
      patch.last_email_at = g.lastDate;
      emailsUpdated++;
    }
    // real mail to/from an inferred address proves it exists
    if (g && c.email_inferred) patch.email_inferred = false;
    const meetingAt = meetings?.get(email);
    if (meetingAt && (!c.last_meeting_at || c.last_meeting_at < meetingAt)) {
      patch.last_meeting_at = meetingAt;
      meetingsUpdated++;
    }
    if (Object.keys(patch).length > 0) {
      tasks.push(async () => {
        await supabase.from("contacts").update(patch).eq("id", c.id);
      });
    }
  }

  await mapLimit(tasks, 6, (t) => t());
  return { emailsUpdated, meetingsUpdated };
}

export async function markSynced(userId: string, which: { gmail?: boolean; calendar?: boolean }) {
  const now = new Date().toISOString();
  await supabase.from("sync_state").upsert({
    user_id: userId,
    ...(which.gmail ? { gmail_synced_at: now } : {}),
    ...(which.calendar ? { calendar_synced_at: now } : {}),
    updated_at: now,
  });
}

/** Full activity sync: Gmail dates + Calendar meetings → contacts. */
export async function syncActivity(
  session: Session,
  contacts: Contact[],
  onProgress?: (p: ScanProgress) => void,
): Promise<{ emailsUpdated: number; meetingsUpdated: number }> {
  const token = session.provider_token;
  if (!token) throw new ReauthError();
  const self = session.user.email ?? "";
  const gmail = await scanGmail(token, self, {}, onProgress);
  const meetings = await scanCalendar(token, self);
  const result = await applyActivity(contacts, gmail, meetings);
  await markSynced(session.user.id, { gmail: true, calendar: true });
  return result;
}
