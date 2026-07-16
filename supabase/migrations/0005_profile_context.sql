-- ═══════════════════════════════════════════════════════════════════
-- Richer personal context for AI drafting (replaces the old one-line
-- "headline"; that column stays but the UI no longer uses it).
-- ═══════════════════════════════════════════════════════════════════

alter table public.profiles
  add column languages    text,   -- "English, French, Mandarin"
  add column education    text,   -- schools attended
  add column work_history text,   -- jobs worked at
  add column cities_lived text;   -- "Vancouver, Toronto, London"
