-- ═══════════════════════════════════════════════════════════════════
-- Work vs personal channels. `email` stays the primary (used for
-- sending, dedupe and activity matching); these label the rest.
-- Imports fill them from source labels (Google contact types) or by
-- guessing: freemail domain → personal, company domain → work.
-- ═══════════════════════════════════════════════════════════════════

alter table public.contacts
  add column email_work     text,
  add column email_personal text,
  add column phone_work     text,
  add column phone_personal text;
