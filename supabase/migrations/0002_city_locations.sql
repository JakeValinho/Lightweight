-- ═══════════════════════════════════════════════════════════════════
-- Map support: per-user geocoding cache with manual overrides.
-- Cities are matched once (Open-Meteo geocoder, ranked by population,
-- biased by country/region hints) and cached here; the user can
-- re-point any city from the map's "Manage locations" panel.
-- ═══════════════════════════════════════════════════════════════════

create table public.city_locations (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  city          text not null,              -- normalized key (lowercased contact city)
  resolved_name text,                       -- "Vancouver, British Columbia, Canada"
  latitude      double precision,
  longitude     double precision,
  country       text,
  admin1        text,                       -- state / province
  population    bigint,
  status        text not null default 'resolved'
                check (status in ('resolved','manual','not_found')),
  candidates    jsonb not null default '[]'::jsonb,  -- alternates for re-pointing
  updated_at    timestamptz not null default now(),
  unique (user_id, city)
);

alter table public.city_locations enable row level security;

create policy "own city_locations" on public.city_locations
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
