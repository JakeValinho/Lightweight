// Supabase's REST API returns at most 1,000 rows per request, so any table
// that can outgrow that (contacts, group memberships, email log, campaign
// recipients…) must be read in pages — a single .select() silently truncates.
import { supabase } from "./supabase";

const PAGE = 1000;

/**
 * Fetch every row of a table, paging past the 1,000-row cap.
 *
 * `order` must be a UNIQUE column (default "id"; contact_groups uses
 * "contact_id") — paging on a non-unique column like created_at can skip or
 * duplicate rows when values tie. Sort by display order client-side instead.
 * `modify` adds filters to each page request (e.g. q => q.eq("campaign_id", id)).
 *
 * On error it logs and returns what it has — same "show what we got" behavior
 * as the unchecked .select() calls it replaces.
 */
export async function fetchAll<T = Record<string, unknown>>(
  table: string,
  select = "*",
  opts: {
    order?: string;
    ascending?: boolean;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    modify?: (q: any) => any;
  } = {},
): Promise<T[]> {
  const { order = "id", ascending = true, modify } = opts;
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = supabase
      .from(table)
      .select(select)
      .order(order, { ascending })
      .range(from, from + PAGE - 1);
    if (modify) q = modify(q);
    const { data, error } = await q;
    if (error) {
      console.error(`fetchAll(${table}): ${error.message}`);
      break;
    }
    const batch = (data ?? []) as T[];
    out.push(...batch);
    if (batch.length < PAGE) break;
  }
  return out;
}
