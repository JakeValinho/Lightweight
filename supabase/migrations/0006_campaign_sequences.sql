-- ═══════════════════════════════════════════════════════════════════
-- Mail-merge campaigns with follow-up sequences and send windows.
--   follow_ups            [{subject, body, days_after}] — sent after the
--                         previous email unless the person replied
--   send_window_start/end minutes from midnight; each send picks a
--                         random time inside the window
--   use_recipient_timezone  send at the recipient's local time (from
--                         their city) — falls back to owner_timezone
--   merge_vars            per-recipient values for custom tokens like {statement}
--   stage                 0 = initial email, 1 = first follow-up, …
-- ═══════════════════════════════════════════════════════════════════

alter table public.campaigns
  add column follow_ups             jsonb   not null default '[]'::jsonb,
  add column send_window_start      integer not null default 540,  -- 9:00
  add column send_window_end        integer not null default 660,  -- 11:00
  add column use_recipient_timezone boolean not null default true,
  add column owner_timezone         text;

alter table public.campaign_recipients
  add column merge_vars jsonb   not null default '{}'::jsonb,
  add column stage      integer not null default 0,
  add column timezone   text;

-- IANA timezone captured while geocoding (Open-Meteo returns it free)
alter table public.city_locations
  add column timezone text;
