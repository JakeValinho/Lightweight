// Shared config — loaded by the background worker (importScripts), the
// LinkedIn content script, and the popup. The anon key is public by design
// (row-level security does the protecting); the user JWT comes from your
// logged-in Lightweight session via app-bridge.js.
globalThis.LW_CONFIG = {
  SUPABASE_URL: "https://zdujuobuqufijfbdvzfm.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_OVLkdqjw6Gem0Yt9m5ymug_KnJsqIwK",
  APP_URL: "http://localhost:5173",
  // safety cap on how many connections one sync will walk
  // (~40 profiles/request with jittered 0.6–1.2s pauses → 3000 ≈ 2 minutes)
  MAX_CONNECTIONS: 3000,
  // don't re-walk the network more often than this without an explicit override
  SYNC_COOLDOWN_HOURS: 8,
  // per-run cap on full-profile fetches used to verify suspected job changes
  VERIFY_CAP: 25,
};
