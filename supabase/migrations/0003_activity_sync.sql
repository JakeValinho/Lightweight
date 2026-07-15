-- ═══════════════════════════════════════════════════════════════════
-- Activity tracking: when did you last actually talk to each contact?
--   last_email_at   — last Gmail message either direction (from sync)
--   last_meeting_at — last calendar event you both attended (from sync)
--   last_contacted_at (existing) — last send through the app
-- "Last spoke" in the UI = the most recent of the three.
-- ═══════════════════════════════════════════════════════════════════

alter table public.contacts
  add column last_email_at   timestamptz,
  add column last_meeting_at timestamptz;

create table public.sync_state (
  user_id            uuid primary key references auth.users (id) on delete cascade,
  gmail_synced_at    timestamptz,
  calendar_synced_at timestamptz,
  updated_at         timestamptz not null default now()
);

alter table public.sync_state enable row level security;

create policy "own sync_state" on public.sync_state
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
