// Duplicate detection + merging. Clusters with no conflicting fields
// merge automatically; anything genuinely conflicting goes to the user.
//
// Identity evidence, strongest first:
//  - same email / same LinkedIn profile → always the same person (hard link)
//  - same full name → linked ONLY when nothing contradicts it: two "Jim
//    Browns" at different companies, with different LinkedIn profiles, or
//    with real emails at different corporate domains stay separate
//  - similar emails at one domain (jbrown@ ≈ jim.brown@) → heuristic link
//  - a nameless record whose LinkedIn URL spells a name that matches
//    someone (linkedin.com/in/jim-brown-1a2b) → heuristic link
// Heuristic ("soft") clusters are excluded from one-click auto-merge — a
// human confirms them individually.
//
// Emails: a real address always beats an inferred guess; two real ones at
// different domains (work + personal) auto-sort into their slots.
import { supabase } from "./supabase";
import { guessEmailType, isFreemailDomain } from "./people";
import { unionSources, type Contact } from "./types";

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
  /** why these records were linked ("same email", "similar emails …") */
  reasons: string[];
  /** true when the cluster relies on heuristic evidence — no auto-merge */
  soft: boolean;
}

export interface DetectResult {
  clusters: MergeCluster[];
  /** same-name pairs kept apart because they look like different people */
  sameNameSkipped: number;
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

/** "linkedin.com/in/jim-brown-48b890271" → "jim brown" (id junk dropped). */
export function nameFromSlug(url: string | null | undefined): string | null {
  const li = liKey(url);
  if (!li || !li.includes("/")) return null;
  const tokens = (li.split("/")[1] ?? "")
    .split("-")
    .filter((t) => /^[a-z]{2,}$/.test(t));
  return tokens.length >= 2 ? tokens.join(" ") : null;
}

const stripLocal = (s: string) =>
  s
    .toLowerCase()
    .replace(/\+.*$/, "")
    .replace(/\d+$/, "");

/**
 * Could two email local parts belong to the same person?
 * "jim.brown" ≈ "jbrown" ≈ "jimbrown" ≈ "brownj" ≈ "j.brown" — one side
 * must parse as (first, last); the other must be a known short form of it.
 */
export function localsCompatible(aRaw: string, bRaw: string): boolean {
  const a = stripLocal(aRaw);
  const b = stripLocal(bRaw);
  if (!a || !b) return false;
  if (a === b) return true;

  const matches = (parsed: string, other: string): boolean => {
    const chunks = parsed.split(/[._-]/).filter(Boolean);
    if (chunks.length !== 2) return false;
    const [f, l] = chunks;
    if (f.length < 2 || l.length < 2) return false; // need a real first + last
    const joined = other.replace(/[._-]/g, "");
    if ([f + l, l + f, f[0] + l, l + f[0], f + l[0]].includes(joined)) return true;
    // "j.brown" vs "jim.brown": same last, one first is the other's initial
    const oc = other.split(/[._-]/).filter(Boolean);
    if (oc.length === 2) {
      const [of, ol] = oc;
      if (ol === l && (of === f[0] || f === of[0])) return true;
    }
    return false;
  };
  return matches(a, b) || matches(b, a);
}

/** Do two records' recorded names rule out being the same person? */
function namesContradict(x: Contact, y: Contact): boolean {
  const xf = norm(x.first_name).toLowerCase();
  const yf = norm(y.first_name).toLowerCase();
  const xl = norm(x.last_name).toLowerCase();
  const yl = norm(y.last_name).toLowerCase();
  if (xl && yl && xl !== yl) return true;
  if (xf.length > 1 && yf.length > 1 && xf !== yf) return true; // Jim vs Jane
  if (xf && yf && xf[0] !== yf[0]) return true; // initials must agree
  return false;
}

/** Hard evidence that two same-name records are DIFFERENT people. */
function differentPeople(a: Contact, b: Contact): boolean {
  const liA = liKey(a.linkedin_url);
  const liB = liKey(b.linkedin_url);
  if (liA && liB && liA !== liB) return true; // two distinct profiles

  const compA = norm(a.company).toLowerCase();
  const compB = norm(b.company).toLowerCase();
  if (compA && compB && compA !== compB) return true; // two companies

  // real emails at two different corporate domains
  const domA = !a.email_inferred ? norm(a.email).toLowerCase().split("@")[1] : undefined;
  const domB = !b.email_inferred ? norm(b.email).toLowerCase().split("@")[1] : undefined;
  if (domA && domB && domA !== domB && !isFreemailDomain(domA) && !isFreemailDomain(domB))
    return true;

  return false;
}

interface Edge {
  a: string;
  b: string;
  hard: boolean;
  reason: string;
}

/**
 * Build identity edges between records, then union them into clusters.
 * A cluster is "soft" when heuristic edges are needed to hold it together.
 */
export function detectClusters(contacts: Contact[]): DetectResult {
  const byId = new Map(contacts.map((c) => [c.id, c]));
  const edges: Edge[] = [];
  let sameNameSkipped = 0;

  // exact keys — email and LinkedIn profile are hard identity
  const exact = (key: string, ids: string[], reason: string) => {
    for (let i = 1; i < ids.length; i++) {
      edges.push({ a: ids[0], b: ids[i], hard: true, reason });
    }
    void key;
  };
  const emailKeys = new Map<string, string[]>();
  const liKeys = new Map<string, string[]>();
  for (const c of contacts) {
    const email = norm(c.email).toLowerCase();
    if (email) (emailKeys.get(email) ?? emailKeys.set(email, []).get(email)!).push(c.id);
    const li = liKey(c.linkedin_url);
    if (li) (liKeys.get(li) ?? liKeys.set(li, []).get(li)!).push(c.id);
  }
  for (const [k, ids] of emailKeys) if (ids.length > 1) exact(k, ids, `same email (${k})`);
  for (const [k, ids] of liKeys) if (ids.length > 1) exact(k, ids, "same LinkedIn profile");

  // names — real ones, plus names spelled out by a LinkedIn URL when the
  // record itself has no usable name
  const nameGroups = new Map<string, { id: string; derived: boolean }[]>();
  const addName = (key: string, id: string, derived: boolean) => {
    const list = nameGroups.get(key) ?? nameGroups.set(key, []).get(key)!;
    if (!list.some((e) => e.id === id)) list.push({ id, derived });
  };
  for (const c of contacts) {
    const name = nameKeyOf(c);
    if (name.includes(" ")) addName(name, c.id, false);
    else {
      const slugName = nameFromSlug(c.linkedin_url);
      if (slugName) addName(slugName, c.id, true);
    }
  }
  for (const [name, members] of nameGroups) {
    if (members.length < 2 || members.length > 20) continue; // huge groups = junk data
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const ca = byId.get(members[i].id)!;
        const cb = byId.get(members[j].id)!;
        if (differentPeople(ca, cb)) {
          sameNameSkipped++;
          continue;
        }
        const derived = members[i].derived || members[j].derived;
        edges.push({
          a: ca.id,
          b: cb.id,
          hard: !derived,
          reason: derived ? `LinkedIn URL spells “${name}”` : `same name (${name})`,
        });
      }
    }
  }

  // similar emails at the same corporate domain (jbrown@ ≈ jim.brown@)
  const byDomain = new Map<string, Contact[]>();
  for (const c of contacts) {
    const email = norm(c.email).toLowerCase();
    const domain = email.split("@")[1];
    if (!email || !domain || isFreemailDomain(domain)) continue;
    (byDomain.get(domain) ?? byDomain.set(domain, []).get(domain)!).push(c);
  }
  for (const group of byDomain.values()) {
    if (group.length < 2 || group.length > 60) continue;
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const ca = group[i];
        const cb = group[j];
        const la = ca.email!.toLowerCase().split("@")[0];
        const lb = cb.email!.toLowerCase().split("@")[0];
        if (la === lb) continue; // identical — the exact-email edge has it
        if (!localsCompatible(la, lb)) continue;
        if (namesContradict(ca, cb)) continue;
        edges.push({
          a: ca.id,
          b: cb.id,
          hard: false,
          reason: `similar emails (${la}@ ≈ ${lb}@)`,
        });
      }
    }
  }

  // union-find twice: all edges → clusters; hard edges only → softness test
  const makeUf = () => {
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
    return { find, union: (a: string, b: string) => parent.set(find(a), find(b)) };
  };
  const all = makeUf();
  const hardOnly = makeUf();
  for (const e of edges) {
    all.union(e.a, e.b);
    if (e.hard) hardOnly.union(e.a, e.b);
  }

  const groups = new Map<string, Contact[]>();
  for (const c of contacts) {
    const root = all.find(c.id);
    (groups.get(root) ?? groups.set(root, []).get(root)!).push(c);
  }

  const clusters: MergeCluster[] = [];
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const cluster = computeMerge(group);
    const ids = new Set(group.map((c) => c.id));
    cluster.reasons = [
      ...new Set(edges.filter((e) => ids.has(e.a) && ids.has(e.b)).map((e) => e.reason)),
    ];
    // soft = removing heuristic edges would split the cluster apart
    cluster.soft = new Set(group.map((c) => hardOnly.find(c.id))).size > 1;
    clusters.push(cluster);
  }
  return { clusters, sameNameSkipped };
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

  // provenance: the merged record carries every origin that fed any record
  auto.sources = unionSources(
    [],
    ...sorted.flatMap((c) => (c.sources?.length ? c.sources : [c.source])),
  );

  return { primary, duplicates: sorted.slice(1), auto, conflicts, reasons: [], soft: false };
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

  // 1. settle the bin first (group tags may only live inside the bin), then
  //    copy over the duplicates' memberships that belong to that bin
  const finalBin = (payload.bin_id as string | null) ?? null;
  if (finalBin !== primary.bin_id) {
    await supabase.from("contacts").update({ bin_id: finalBin }).eq("id", primary.id);
  }
  const { data: dupGroups } = await supabase
    .from("contact_groups")
    .select("group_id, user_id, group:groups(bin_id)")
    .in("contact_id", dupIds);
  const movable = (dupGroups ?? []).filter(
    (g) => (g.group as unknown as { bin_id: string | null } | null)?.bin_id === finalBin,
  );
  if (movable.length > 0) {
    await supabase.from("contact_groups").upsert(
      movable.map((g) => ({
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
