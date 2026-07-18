-- 0008: multi-source tracking, bin anchors, and bin/group consistency.

-- ── 1. contacts.sources ─────────────────────────────────────────────
-- Every place a record's info came from ("csv", "linkedin", "gmail"…).
-- Inserts seed it with their source; enrichments append; merges union.
alter table public.contacts
  add column if not exists sources jsonb not null default '[]'::jsonb;

update public.contacts
  set sources = to_jsonb(array[source])
  where sources = '[]'::jsonb and source is not null;

-- ── 2. bin anchors become actionable ────────────────────────────────
-- A bin can anchor on a concrete field ("city = Vancouver") so creating
-- or re-applying it auto-claims matching contacts.
alter table public.bins
  add column if not exists anchor_field text
  check (anchor_field is null or anchor_field in ('city', 'company', 'country', 'title'));

-- ── 3. groups only within their bin ─────────────────────────────────
-- A contact may carry a group tag only while they are in that group's bin.

-- 3a. drop memberships that already violate the rule
delete from public.contact_groups cg
using public.contacts c, public.groups g
where cg.contact_id = c.id
  and cg.group_id = g.id
  and c.bin_id is distinct from g.bin_id;

-- 3b. block new cross-bin memberships
create or replace function public.enforce_group_bin()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select bin_id from public.contacts where id = new.contact_id)
     is distinct from
     (select bin_id from public.groups where id = new.group_id) then
    raise exception 'contact must be in the group''s bin to join the group';
  end if;
  return new;
end $$;

drop trigger if exists contact_groups_bin_check on public.contact_groups;
create trigger contact_groups_bin_check
  before insert or update on public.contact_groups
  for each row execute function public.enforce_group_bin();

-- 3c. moving a contact to another bin drops group tags from the old bin
create or replace function public.prune_groups_on_bin_change()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.bin_id is distinct from old.bin_id then
    delete from public.contact_groups cg
    using public.groups g
    where cg.contact_id = new.id
      and cg.group_id = g.id
      and g.bin_id is distinct from new.bin_id;
  end if;
  return new;
end $$;

drop trigger if exists contacts_prune_groups on public.contacts;
create trigger contacts_prune_groups
  after update of bin_id on public.contacts
  for each row execute function public.prune_groups_on_bin_change();
