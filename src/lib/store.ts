// Shared client-side cache of the tables (almost) every page needs.
// The first page to mount fetches them; navigating between pages then reuses
// the cached rows instantly, with a background refresh only when the cache is
// older than a minute (stale-while-revalidate — covers writes the app didn't
// make itself, like the Chrome extension inserting contacts). Anything in the
// app that writes contacts / bins / groups / memberships calls
// invalidateStore() so every page sees the change immediately.
import { useEffect, useSyncExternalStore } from "react";
import { fetchAll } from "./fetchAll";
import { supabase } from "./supabase";
import type { Bin, Contact, ContactGroup, Group } from "./types";

export interface StoreSnapshot {
  contacts: Contact[];
  bins: Bin[];
  groups: Group[];
  memberships: ContactGroup[];
  /** false until the first fetch lands */
  loaded: boolean;
}

const EMPTY: StoreSnapshot = {
  contacts: [],
  bins: [],
  groups: [],
  memberships: [],
  loaded: false,
};

const STALE_MS = 60_000;

let snapshot: StoreSnapshot = EMPTY;
let fetchedAt = 0; // epoch ms of the last successful fetch
let generation = 0; // an older fetch must never overwrite a newer one
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit() {
  for (const fn of listeners) fn();
}

async function fetchSnapshot(): Promise<void> {
  const gen = ++generation;
  const [c, b, g, m] = await Promise.all([
    fetchAll<Contact>("contacts"),
    supabase.from("bins").select("*").order("created_at"),
    supabase.from("groups").select("*").order("created_at"),
    fetchAll<ContactGroup>("contact_groups", "*", { order: "contact_id" }),
  ]);
  if (gen !== generation) return; // superseded by a newer fetch or clearStore
  snapshot = {
    contacts: c.sort((x, y) => (y.created_at ?? "").localeCompare(x.created_at ?? "")),
    bins: (b.data as Bin[]) ?? [],
    groups: (g.data as Group[]) ?? [],
    memberships: m,
    loaded: true,
  };
  fetchedAt = Date.now();
  emit();
}

function track(p: Promise<void>): Promise<void> {
  inflight = p;
  void p.finally(() => {
    if (inflight === p) inflight = null;
  });
  return p;
}

/** Fetch unless a fetch is already in flight (dedupes concurrent mounts). */
export function refreshStore(): Promise<void> {
  return inflight ?? track(fetchSnapshot());
}

/**
 * Call after any write to contacts / bins / groups / memberships.
 * Always starts a fresh fetch — an in-flight one may predate the write.
 */
export function invalidateStore(): Promise<void> {
  return track((inflight ?? Promise.resolve()).then(() => fetchSnapshot()));
}

/** Wipe the cache on sign-out so the next user never sees stale rows. */
export function clearStore(): void {
  generation++; // cancels anything in flight
  inflight = null;
  snapshot = EMPTY;
  fetchedAt = 0;
  emit();
}

/**
 * Cached contacts / bins / groups / memberships for pages.
 * Renders instantly from cache; refreshes in the background when stale.
 */
export function useStore(): StoreSnapshot {
  const snap = useSyncExternalStore(subscribe, () => snapshot);
  useEffect(() => {
    if (!snapshot.loaded || Date.now() - fetchedAt > STALE_MS) void refreshStore();
  }, []);
  return snap;
}
