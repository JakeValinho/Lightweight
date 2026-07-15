-- ═══════════════════════════════════════════════════════════════════
-- Lightweight PRM — initial schema
-- Run via `supabase db push` or paste into the Supabase SQL editor.
-- ═══════════════════════════════════════════════════════════════════

create extension if not exists pgcrypto;

-- ── profiles: the "personal section" that feeds AI drafting ─────────
create table public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  full_name     text,
  email         text,
  headline      text,          -- e.g. "Finance student at UBC" / "Associate at X"
  location      text,
  bio           text,          -- background, interests, story — context for AI drafts
  goals         text,          -- what you're currently after (job hunt, clients, ...)
  writing_style text,          -- tone preferences the AI should mimic
  signature     text,          -- appended to outgoing emails
  updated_at    timestamptz not null default now()
);

-- ── google_tokens: refresh token so edge functions can send Gmail ───
-- Written once at login; read only by edge functions (service role).
create table public.google_tokens (
  user_id       uuid primary key references auth.users (id) on delete cascade,
  refresh_token text not null,
  updated_at    timestamptz not null default now()
);

-- ── bins: mutually exclusive buckets with an anchor attribute ───────
create table public.bins (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  name        text not null,
  anchor      text,            -- the anchor attribute, e.g. "Vancouver"
  description text,
  created_at  timestamptz not null default now()
);

-- ── groups: free-form, non-exclusive, live inside a bin ─────────────
create table public.groups (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  bin_id     uuid not null references public.bins (id) on delete cascade,
  name       text not null,
  color      text not null default '#2563eb',
  created_at timestamptz not null default now()
);

-- ── contacts ────────────────────────────────────────────────────────
-- bin_id is a single column ⇒ bins are mutually exclusive by design.
-- custom holds user-defined categories as {key: value} (defs in field_defs).
create table public.contacts (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users (id) on delete cascade,
  bin_id            uuid references public.bins (id) on delete set null,
  first_name        text,
  last_name         text,
  email             text,
  phone             text,
  company           text,
  title             text,
  city              text,
  country           text,
  linkedin_url      text,
  website           text,
  notes             text,
  source            text not null default 'manual',  -- manual | csv | google
  custom            jsonb not null default '{}'::jsonb,
  last_contacted_at timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create unique index contacts_user_email_uniq
  on public.contacts (user_id, lower(email)) where email is not null;
create index contacts_user_company_idx on public.contacts (user_id, company);
create index contacts_user_city_idx    on public.contacts (user_id, city);
create index contacts_user_bin_idx     on public.contacts (user_id, bin_id);

-- ── field_defs: user-defined custom categories ──────────────────────
create table public.field_defs (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  key        text not null,   -- machine key used inside contacts.custom
  label      text not null,   -- display label
  created_at timestamptz not null default now(),
  unique (user_id, key)
);

-- ── contact_groups: many-to-many, groups are NOT exclusive ──────────
create table public.contact_groups (
  contact_id uuid not null references public.contacts (id) on delete cascade,
  group_id   uuid not null references public.groups (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  primary key (contact_id, group_id)
);

-- ── campaigns: drip email sequences ─────────────────────────────────
-- Recipients are spaced interval_days apart so contacts at the same
-- company don't all get emailed the same week.
create table public.campaigns (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users (id) on delete cascade,
  name          text not null,
  subject       text not null default '',
  body          text not null default '',   -- supports {{first_name}} etc.
  interval_days integer not null default 7 check (interval_days >= 1),
  start_at      timestamptz not null default now(),
  status        text not null default 'draft'
                check (status in ('draft','active','paused','completed')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table public.campaign_recipients (
  id           uuid primary key default gen_random_uuid(),
  campaign_id  uuid not null references public.campaigns (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  contact_id   uuid not null references public.contacts (id) on delete cascade,
  position     integer not null default 0,
  scheduled_at timestamptz not null,
  status       text not null default 'pending'
               check (status in ('pending','sent','failed','skipped')),
  subject      text,            -- per-recipient override (e.g. AI-personalized)
  body         text,
  sent_at      timestamptz,
  error        text,
  unique (campaign_id, contact_id)
);

create index campaign_recipients_due_idx
  on public.campaign_recipients (status, scheduled_at);

-- ── email_log: every email sent through the app ─────────────────────
create table public.email_log (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users (id) on delete cascade,
  contact_id        uuid references public.contacts (id) on delete set null,
  campaign_id       uuid references public.campaigns (id) on delete set null,
  to_email          text not null,
  subject           text not null,
  snippet           text,
  gmail_message_id  text,
  sent_at           timestamptz not null default now()
);

create index email_log_user_sent_idx on public.email_log (user_id, sent_at desc);

-- ═══════════════════════════════════════════════════════════════════
-- Row level security: every row is private to its owner
-- ═══════════════════════════════════════════════════════════════════

alter table public.profiles            enable row level security;
alter table public.google_tokens       enable row level security;
alter table public.bins                enable row level security;
alter table public.groups              enable row level security;
alter table public.contacts            enable row level security;
alter table public.field_defs          enable row level security;
alter table public.contact_groups      enable row level security;
alter table public.campaigns           enable row level security;
alter table public.campaign_recipients enable row level security;
alter table public.email_log           enable row level security;

create policy "own profile" on public.profiles
  for all using (auth.uid() = id) with check (auth.uid() = id);

create policy "own google_tokens" on public.google_tokens
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own bins" on public.bins
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own groups" on public.groups
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own contacts" on public.contacts
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own field_defs" on public.field_defs
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own contact_groups" on public.contact_groups
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own campaigns" on public.campaigns
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own campaign_recipients" on public.campaign_recipients
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own email_log" on public.email_log
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- ═══════════════════════════════════════════════════════════════════
-- Triggers
-- ═══════════════════════════════════════════════════════════════════

-- Auto-create a profile row on signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, email)
  values (new.id, new.raw_user_meta_data ->> 'full_name', new.email)
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Keep updated_at fresh
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger contacts_updated_at  before update on public.contacts
  for each row execute function public.set_updated_at();
create trigger campaigns_updated_at before update on public.campaigns
  for each row execute function public.set_updated_at();
create trigger profiles_updated_at  before update on public.profiles
  for each row execute function public.set_updated_at();

-- ═══════════════════════════════════════════════════════════════════
-- OPTIONAL: schedule drip processing with pg_cron + pg_net
-- (Enable both extensions in Dashboard → Database → Extensions first,
--  replace YOUR-PROJECT-REF / YOUR-ANON-KEY / YOUR-CRON-SECRET, then run.)
-- ═══════════════════════════════════════════════════════════════════
-- select cron.schedule(
--   'process-campaigns-hourly',
--   '0 * * * *',
--   $$
--   select net.http_post(
--     url     := 'https://YOUR-PROJECT-REF.supabase.co/functions/v1/process-campaigns',
--     headers := jsonb_build_object(
--       'Content-Type',  'application/json',
--       'Authorization', 'Bearer YOUR-ANON-KEY',
--       'x-cron-secret', 'YOUR-CRON-SECRET'
--     ),
--     body    := '{}'::jsonb
--   );
--   $$
-- );
