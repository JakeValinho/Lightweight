// Duplicate detection + merging. Clusters with no conflicting fields
// merge automatically; anything genuinely conflicting goes to the user.
import { supabase } from "./supabase";
import type { Contact } from "./types";

export const MERGE_FIELDS: { key: keyof Contact; label: string }[] = [
  { key: "first_name", label: "First name" },
  { key: "last_name", label: "Last name" },
  { key: "email", label: "Email" },
  { key: "phone", label: "Phone" },
  { key: "email_work", label: "Work email" },
  { key: "email_personal", label: "Personal email" },
  { key: "phone_work", label: "Work phone" },
  { key: "phone_personal", label: "Personal phone" },
  { key: "company", label: "Company" },
  { key: "title", label: "Title" },
  { key: "city", label: "City" },
  { key: "country", label: "Country" },
  { key: "linkedin_url", label: "LinkedIn URL" },
  { key: "website", label: "Website" },
];

export interface MergeConflict {
  key: string; // Contact field key, "bin_id", or "custom:<key>"
  label: string;
  options: string[]; // distinct non-empty values (bin_id: bin ids)
}

export interface MergeCluster {
  primary: Contact; // oldest — survives the merge
  duplicates: Contact[];
  auto: Record<string, unknown>; // fields that resolve without input
  conflicts: MergeConflict[];
}

function norm(v: string | null | undefined): string {
  return (v ?? "").trim();
}

/** Duplicates = same full name (both parts of a name present, case-insensitive). */
export function detectClusters(contacts: Contact[]): MergeCluster[] {
  const byName = new Map<string, Contact[]>();
  for (const c of contacts) {
    const name = `${norm(c.first_name)} ${norm(c.last_name)}`.trim().toLowerCase();
    // single-word names ("john") are too ambiguous to auto-cluster
    if (!name.includes(" ")) continue;
    const list = byName.get(name);
    if (list) list.push(c);
    else byName.set(name, [c]);
  }
  return [...byName.values()]
    .filter((group) => group.length > 1)
    .map((group) => computeMerge(group));
}

export function computeMerge(group: Contact[]): MergeCluster {
  const sorted = [...group].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const primary = sorted[0];
  const auto: Record<string, unknown> = {};
  const conflicts: MergeConflict[] = [];

  for (const { key, label } of MERGE_FIELDS) {
    const values = [
      ...new Set(
        sorted
          .map((c) => norm(c[key] as string | null))
          .filter(Boolean)
          .map((v) => (key === "email" ? v.toLowerCase() : v)),
      ),
    ];
    if (values.length === 0) auto[key] = null;
    else if (values.length === 1) auto[key] = values[0];
    else conflicts.push({ key, label, options: values });
  }

  // bin: prefer the one that's set; two different bins = a real conflict
  const binIds = [...new Set(sorted.map((c) => c.bin_id).filter(Boolean))] as string[];
  if (binIds.length <= 1) auto.bin_id = binIds[0] ?? null;
  else conflicts.push({ key: "bin_id", label: "Bin", options: binIds });

  // notes concatenate — never a conflict
  const notes = [...new Set(sorted.map((c) => norm(c.notes)).filter(Boolean))];
  auto.notes = notes.length > 0 ? notes.join("\n---\n") : null;

  // custom categories merge per key
  const customKeys = new Set<string>();
  for (const c of sorted) for (const k of Object.keys(c.custom ?? {})) customKeys.add(k);
  const mergedCustom: Record<string, string> = {};
  for (const k of customKeys) {
    const values = [
      ...new Set(sorted.map((c) => norm(c.custom?.[k])).filter(Boolean)),
    ];
    if (values.length === 1) mergedCustom[k] = values[0];
    else if (values.length > 1) {
      conflicts.push({ key: `custom:${k}`, label: k, options: values });
    }
  }
  auto.custom = mergedCustom;

  // activity timestamps: most recent wins — never a conflict
  const maxOf = (key: "last_contacted_at" | "last_email_at" | "last_meeting_at") => {
    const dates = sorted.map((c) => c[key]).filter(Boolean) as string[];
    return dates.length > 0 ? dates.sort()[dates.length - 1] : null;
  };
  auto.last_contacted_at = maxOf("last_contacted_at");
  auto.last_email_at = maxOf("last_email_at");
  auto.last_meeting_at = maxOf("last_meeting_at");

  return { primary, duplicates: sorted.slice(1), auto, conflicts };
}

/**
 * Merge a cluster: move group memberships, campaign spots and email history
 * onto the primary, delete the duplicates, then write the merged fields.
 * `resolutions` must contain a chosen value for every conflict key.
 */
export async function executeMerge(
  cluster: MergeCluster,
  resolutions: Record<string, string>,
): Promise<void> {
  const { primary, duplicates, auto, conflicts } = cluster;
  const dupIds = duplicates.map((d) => d.id);

  // final payload = auto + resolved conflicts
  const payload: Record<string, unknown> = { ...auto };
  const custom = { ...(auto.custom as Record<string, string>) };
  for (const conflict of conflicts) {
    const chosen = resolutions[conflict.key];
    if (chosen === undefined) throw new Error(`Unresolved conflict: ${conflict.label}`);
    if (conflict.key.startsWith("custom:")) custom[conflict.key.slice(7)] = chosen;
    else payload[conflict.key] = chosen || null;
  }
  payload.custom = custom;

  // 1. copy the duplicates' group memberships onto the primary
  const { data: dupGroups } = await supabase
    .from("contact_groups")
    .select("group_id, user_id")
    .in("contact_id", dupIds);
  if (dupGroups && dupGroups.length > 0) {
    await supabase.from("contact_groups").upsert(
      dupGroups.map((g) => ({
        contact_id: primary.id,
        group_id: g.group_id,
        user_id: g.user_id,
      })),
      { onConflict: "contact_id,group_id", ignoreDuplicates: true },
    );
  }

  // 2. re-point email history (FK would null on delete otherwise)
  await supabase.from("email_log").update({ contact_id: primary.id }).in("contact_id", dupIds);

  // 3. move campaign spots; drop ones where the primary is already enrolled
  const [{ data: dupRecipients }, { data: primaryRecipients }] = await Promise.all([
    supabase.from("campaign_recipients").select("id, campaign_id").in("contact_id", dupIds),
    supabase.from("campaign_recipients").select("campaign_id").eq("contact_id", primary.id),
  ]);
  const enrolled = new Set((primaryRecipients ?? []).map((r) => r.campaign_id as string));
  for (const r of dupRecipients ?? []) {
    if (enrolled.has(r.campaign_id as string)) {
      await supabase.from("campaign_recipients").delete().eq("id", r.id);
    } else {
      await supabase.from("campaign_recipients").update({ contact_id: primary.id }).eq("id", r.id);
      enrolled.add(r.campaign_id as string);
    }
  }

  // 4. delete duplicates first (frees any unique email), then write the merge
  const { error: delErr } = await supabase.from("contacts").delete().in("id", dupIds);
  if (delErr) throw new Error(delErr.message);
  const { error: updErr } = await supabase.from("contacts").update(payload).eq("id", primary.id);
  if (updErr) throw new Error(updErr.message);
}
