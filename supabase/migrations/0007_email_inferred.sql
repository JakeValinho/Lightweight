-- ═══════════════════════════════════════════════════════════════════
-- Inferred emails: addresses generated from name + company (e.g.
-- jim.brown@barclays.com) are usable but clearly marked unverified.
-- The flag clears when: the user edits/verifies the email, Gmail
-- activity proves the address is real, or a merge finds a real one.
-- ═══════════════════════════════════════════════════════════════════

alter table public.contacts
  add column email_inferred boolean not null default false;
