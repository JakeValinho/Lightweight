export interface Profile {
  id: string;
  full_name: string | null;
  email: string | null;
  headline: string | null; // legacy — no longer shown in the UI
  location: string | null;
  languages: string | null;
  education: string | null;
  work_history: string | null;
  cities_lived: string | null;
  bio: string | null;
  goals: string | null;
  writing_style: string | null;
  signature: string | null;
  updated_at: string;
}

export type AnchorField = "city" | "company" | "country" | "title";

export interface Bin {
  id: string;
  user_id: string;
  name: string;
  anchor: string | null; // the anchor VALUE (e.g. "Vancouver")
  anchor_field: AnchorField | null; // which contact field it matches
  description: string | null;
  created_at: string;
}

export interface Group {
  id: string;
  user_id: string;
  bin_id: string;
  name: string;
  color: string;
  created_at: string;
}

export type ContactSource =
  | "manual"
  | "csv"
  | "google"
  | "gmail"
  | "calendar"
  | "linkedin"
  | "outlook";

export interface Contact {
  id: string;
  user_id: string;
  bin_id: string | null;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  email_inferred: boolean;
  phone: string | null;
  email_work: string | null;
  email_personal: string | null;
  phone_work: string | null;
  phone_personal: string | null;
  company: string | null;
  title: string | null;
  city: string | null;
  country: string | null;
  linkedin_url: string | null;
  website: string | null;
  notes: string | null;
  source: ContactSource;
  /** every origin that contributed info: ["csv","linkedin","gmail",…] */
  sources: string[];
  custom: Record<string, string>;
  last_contacted_at: string | null;
  last_email_at: string | null;
  last_meeting_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SyncState {
  user_id: string;
  gmail_synced_at: string | null;
  calendar_synced_at: string | null;
  updated_at: string;
}

/** Most recent contact of any kind: app send, Gmail either direction, or meeting. */
export function lastInteraction(
  c: Pick<Contact, "last_contacted_at" | "last_email_at" | "last_meeting_at">,
): string | null {
  const dates = [c.last_contacted_at, c.last_email_at, c.last_meeting_at].filter(
    Boolean,
  ) as string[];
  if (dates.length === 0) return null;
  return dates.sort()[dates.length - 1];
}

export interface FieldDef {
  id: string;
  user_id: string;
  key: string;
  label: string;
  created_at: string;
}

export interface ContactGroup {
  contact_id: string;
  group_id: string;
  user_id: string;
}

export type CampaignStatus = "draft" | "active" | "paused" | "completed";

export interface FollowUp {
  subject: string;
  body: string;
  days_after: number; // days after the previous email in the sequence
}

export interface Campaign {
  id: string;
  user_id: string;
  name: string;
  subject: string;
  body: string;
  interval_days: number;
  start_at: string;
  status: CampaignStatus;
  follow_ups: FollowUp[];
  send_window_start: number; // minutes from midnight
  send_window_end: number;
  use_recipient_timezone: boolean;
  owner_timezone: string | null;
  created_at: string;
  updated_at: string;
}

export type RecipientStatus = "pending" | "sent" | "failed" | "skipped";

export interface CampaignRecipient {
  id: string;
  campaign_id: string;
  user_id: string;
  contact_id: string;
  position: number;
  scheduled_at: string;
  status: RecipientStatus;
  subject: string | null;
  body: string | null;
  merge_vars: Record<string, string>;
  stage: number; // 0 = initial email, 1 = first follow-up, …
  timezone: string | null;
  sent_at: string | null;
  error: string | null;
  contact?: Contact;
}

export interface EmailLog {
  id: string;
  user_id: string;
  contact_id: string | null;
  campaign_id: string | null;
  to_email: string;
  subject: string;
  snippet: string | null;
  gmail_message_id: string | null;
  sent_at: string;
}

export interface GeoCandidate {
  name: string;
  latitude: number;
  longitude: number;
  country: string | null;
  country_code: string | null;
  admin1: string | null;
  population: number | null;
  timezone: string | null;
}

export type CityLocationStatus = "resolved" | "manual" | "not_found";

export interface CityLocation {
  id: string;
  user_id: string;
  city: string; // normalized key
  resolved_name: string | null;
  latitude: number | null;
  longitude: number | null;
  country: string | null;
  admin1: string | null;
  population: number | null;
  timezone: string | null;
  status: CityLocationStatus;
  candidates: GeoCandidate[];
  updated_at: string;
}

export function contactName(c: Pick<Contact, "first_name" | "last_name" | "email">): string {
  const name = [c.first_name, c.last_name].filter(Boolean).join(" ");
  return name || c.email || "(no name)";
}

/** Union of a contact's recorded sources plus any new ones, order-preserving. */
export function unionSources(
  existing: string[] | null | undefined,
  ...add: (string | null | undefined)[]
): string[] {
  return [...new Set([...(existing ?? []), ...add.filter(Boolean)] as string[])];
}
