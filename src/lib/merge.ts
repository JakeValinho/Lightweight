// Duplicate detection + merging. Clusters with no conflicting fields
// merge automatically; anything genuinely conflicting goes to the user.
// Clustering unions on full name, LinkedIn profile (format-insensitive),
// and email — so a LinkedIn-captured record merges with the CSV/Gmail one.
// Emails: a real address always beats an inferred guess; two real ones at
// different domains (work + personal) auto-sort into their slots.
import { supabase } from "./supabase";
import { guessEmailType } from "./people";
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

export interface MergeOption {
  value: string;
  label: string;
}

export interface MergeConflict {
  key: string; // Contact field key, "bin_id", or "custom:<key>"
  label: string;
  options: MergeOption[];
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

const opt = (v: string): MergeOption => ({ value: v, label: v });

function nameKeyOf(c: Contact): string {
  return `${norm(c.first_name)} ${norm(c.last_name)}`.trim().toLowerCase();
}

/** Format-insensitive LinkedIn identity: any URL shape → "in/jane-doe". */
function liKey(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = String(url)
    .toLowerCase()
    .match(/linkedin\.com\/(in|pub)\/([^/?#]+)/);
  if (m) return `${m[1]}/${decodeURIComponent(m[2]).replace(/\/+$/, "")}`;
  const trimmed = String(url).trim().toLowerCase().replace(/\/+$/, "");
  return trimmed || null;
}

/**
 * Union-find over three identity signals: full name (both parts present),
 * LinkedIn profile, and email. Any shared signal joins two records into
 * one cluster.
 */
export function detectClusters(contacts: Contact[]): MergeCluster[] {
  const parent = new Map<string, string>();
  for (const c of contacts) parent.set(c.id, c.id);
  const find = (x: string): string => {
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root)!;
    let cur = x;
    while (parent.get(cur) !== cur) {
      const next = parent.get(cur)!;
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  const owners = new Map<string, string>();
  const link = (key: string, id: string) => {
    const owner = owners.get(key);
    if (owner) union(owner, id);
    else owners.set(key, id);
  };

  for (const c of contacts) {
    const name = nameKeyOf(c);
    if (name.includes(" ")) link(`n:${name}`, c.id); // single-word names too ambiguous
    const li = liKey(c.linkedin_url);
    if (li) link(`l:${li}`, c.id);
    const email = norm(c.email).toLowerCase();
    if (email) link(`e:${email}`, c.id);
  }

  const groups = new Map<string, Contact[]>();
  for (const c of contacts) {
    const root = find(c.id);
    const group = groups.get(root);
    if (group) group.push(c);
    else groups.set(root, [c]);
  }
  return [...groups.values()].filter((g) => g.length > 1).map(computeMerge);
}

export function computeMerge(group: Contact[]): MergeCluster {
  const sorted = [...group].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const primary = sorted[0];
  const auto: Record<string, unknown> = {};
  const conflicts: MergeConflict[] = [];

  for (const { key, label } of MERGE_FIELDS) {
    if (key === "email") continue; // handled below with inferred-awareness

    if (key === "linkedin_url") {
      // same profile written differently isn't a conflict
      const bySlug = new Map<string, string>();
      for (const c of sorted) {
        const v = norm(c.linkedin_url);
        if (!v) continue;
        const k = liKey(v)!;
        if (!bySlug.has(k)) bySlug.set(k, v);
      }
      const values = [...bySlug.values()];
      if (values.length <= 1) auto.linkedin_url = values[0] ?? null;
      else conflicts.push({ key, label, options: values.map(opt) });
      continue;
    }

    const values = [
      ...new Set(
        sorted
          .map((c) => norm(c[key] as string | null))
          .filter(Boolean)
          .map((v) => (key.startsWith("email") ? v.toLowerCase() : v)),
      ),
    ];
    if (values.length === 0) auto[key] = null;
    else if (values.length === 1) auto[key] = values[0];
    else conflicts.push({ key, label, options: values.map(opt) });
  }

  // ── email: real beats inferred ────────────────────────────────────
  const holders = new Map<string, boolean>(); // address → held only as inferred?
  for (const c of sorted) {
    const email = norm(c.email).toLowerCase();
    if (!email) continue;
    const inferred = !!c.email_inferred;
    holders.set(email, holders.has(email) ? holders.get(email)! && inferred : inferred);
  }
  const entries = [...holders.entries()].map(([email, inferred]) => ({ email, inferred }));
  const reals = entries.filter((e) => !e.inferred);

  if (entries.length === 0) {
    auto.email = null;
    auto.email_inferred = false;
  } else if (reals.length === 1) {
    // one verified address — inferred guesses on the others are discarded
    auto.email = reals[0].email;
    auto.email_inferred = false;
  } else if (reals.length === 0) {
    if (entries.length === 1) {
      auto.email = entries[0].email;
      auto.email_inferred = true;
    } else {
      conflicts.push({
        key: "email",
        label: "Email",
        options: entries.map((e) => ({ value: e.email, label: `${e.email} (inferred)` })),
      });
    }
  } else if (
    reals.length === 2 &&
    reals[0].email.split("@")[1] !== reals[1].email.split("@")[1] &&
    guessEmailType(reals[0].email) !== guessEmailType(reals[1].email)
  ) {
    // classic work + personal pair — auto-sort into the slots
    const work = guessEmailType(reals[0].email) === "work" ? reals[0].email : reals[1].email;
    const personal = work === reals[0].email ? reals[1].email : reals[0].email;
    const primaryEmail = norm(primary.email).toLowerCase();
    auto.email = reals.some((r) => r.email === primaryEmail) ? primaryEmail : reals[0].email;
    auto.email_inferred = false;
    if (!auto.email_work) auto.email_work = work;
    if (!auto.email_personal) auto.email_personal = personal;
  } else {
    conflicts.push({ key: "email", label: "Email", options: reals.map((r) => opt(r.email)) });
  }

  // bin: prefer the one that's set; two different bins = a real conflict
  const binIds = [...new Set(sorted.map((c) => c.bin_id).filter(Boolean))] as string[];
  if (binIds.length <= 1) auto.bin_id = binIds[0] ?? null;
  else conflicts.push({ key: "bin_id", label: "Bin", options: binIds.map(opt) });

  // notes concatenate — never a conflict
  const notes = [...new Set(sorted.map((c) => norm(c.notes)).filter(Boolean))];
  auto.notes = notes.length > 0 ? notes.join("\n---\n") : null;

  // custom categories merge per key
  const customKeys = new Set<string>();
  for (const c of sorted) for (const k of Object.keys(c.custom ?? {})) customKeys.add(k);
  const mergedCustom: Record<string, string> = {};
  for (const k of customKeys) {
    const values = [...new Set(sorted.map((c) => norm(c.custom?.[k])).filter(Boolean))];
    if (values.length === 1) mergedCustom[k] = values[0];
    else if (values.length > 1) {
      conflicts.push({ key: `custom:${k}`, label: k, options: values.map(opt) });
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

  // a user-resolved email keeps its inferred flag only if EVERY record that
  // held that address held it as inferred
  if (payload.email && payload.email_inferred === undefined) {
    const all = [primary, ...duplicates];
    const holdersOfFinal = all.filter(
      (c) => (c.email ?? "").trim().toLowerCase() === payload.email,
    );
    payload.email_inferred =
      holdersOfFinal.length > 0 && holdersOfFinal.every((c) => c.email_inferred);
  }
  if (!payload.email) payload.email_inferred = false;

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
