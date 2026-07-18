# Lightweight — Personal Relationship Manager

A personal network manager you can use through every stage of life — school, job
hunting, working — to organize the people you know and actually stay in touch with
them through your own Gmail.

**What it does**

- **Contacts** — import from CSV (with column mapping and a downloadable example
  template), Google Contacts (live API), **LinkedIn** (guided Connections.csv
  import), or **Outlook** (guided contacts-export import); standard fields
  (company, title, city, work/personal emails and phones, …) plus unlimited
  **custom categories**; sort and filter by company, city, bin, or group so you
  can see where your network is.
  Delete mode for fast pruning (shift-click selects ranges like a spreadsheet), and
  one-click **merge** for duplicates. Merge weighs identity evidence: same email or
  LinkedIn profile always links records; same *name* links only when nothing
  contradicts it (two Jim Browns at different companies, with different LinkedIn
  profiles or corporate email domains, are recognized as different people and left
  alone); similar emails at one domain (jbrown@ ≈ jim.brown@) and nameless records
  whose LinkedIn URL spells a matching name are flagged as *heuristic* matches —
  shown with their evidence, excluded from auto-merge, confirmed one by one. Clean
  merges are automatic; genuinely conflicting fields ask you to pick.
- **Gmail discovery** — scan your recent mail for *real* conversations (people you
  wrote to; automated/newsletter/promo senders, craigslist-style relay addresses
  and role accounts like about@/staff@ filtered out) and add them as contacts in
  one click. Phone numbers and locations found in **email signatures** are filled
  in automatically — on new imports and on existing contacts missing them — always
  with a note naming the source message.
- **Email inference** — for contacts with a name + company but no email (a common
  CSV shape), **Infer emails** proposes addresses: if you already have someone at
  that company with a real email, their format is copied (jbrown@ vs jim.brown@);
  otherwise it guesses first.last @ a cleaned-up company domain. Every proposal
  is editable before applying, saved with an explanatory note, and marked
  **inferred** — visible on the contact page (with a "mark verified" button) and
  warned about in the compose window. The flag clears automatically when you
  edit the email, when Gmail activity proves the address is real, or when a
  merge finds a real one (real always beats inferred). No-company / no-name
  contacts are flagged as un-inferable instead of silently skipped.
- **“Last spoke” tracking** — syncs Gmail (last email either direction) and Google
  Calendar (last meeting you both attended) per contact, so every contact shows how
  long it's been — and the list sorts by it, longest-quiet first.
- **Bins** — mutually exclusive buckets anchored on a concrete field + value
  (e.g. “People in Vancouver” = *city: Vancouver*). Creating a bin shows how many
  contacts match the anchor and can **auto-assign** them (unbinned by default,
  optionally stealing from other bins); the wand button on a bin card re-applies
  the anchor later to claim newly imported people. An **Add people** button on
  each bin card searches all contacts and files them in (optionally tagging a
  group at the same time). A contact lives in exactly one bin.
- **Groups** — free-form, non-exclusive tags **inside a bin** (Analysts,
  Associates, VPs…). A contact can only carry a group tag while they're in that
  group's bin — enforced by the database; adding someone to a group moves them
  into its bin, and moving bins drops the old bin's tags automatically.
- **Source trail** — every contact records where its info came from
  (`csv`, `linkedin`, `gmail`, `google`, `calendar`, `manual`…). Imports seed it,
  enrichment (signature harvest, LinkedIn updates, re-imports) appends to it,
  merges union it, and the contact page shows the full trail.
- **Drip campaigns with mail-merge** — email a set of people one at a time, spaced
  N days apart (10 people at one company probably sit next to each other — don’t
  blast them the same morning). Templates take contact fields (`[first_name]`,
  `[company]`, `{{my_name}}`) *and* custom per-person fields like `{statement}` —
  a keyboard-only personalize step walks each recipient (Enter advances), and any
  blank contact fields you fill get saved back to the contact. Sends land at a
  random time inside a window you pick, in each recipient's local time (inferred
  from their city; falls back to yours). Optional follow-up emails go out days
  later — and are skipped automatically for anyone who already replied.
- **AI drafting** — a personal profile page (background, goals, writing style,
  signature) feeds Claude, which drafts personalized emails per contact.
- **Gmail integration** — everything sends from *your* Gmail via the API; every send
  is logged and `last contacted` is tracked per person.
- **Map** — your network on a world map (Leaflet + OpenStreetMap, no API key).
  City-level bubbles with counts that split apart as you zoom; click a city to see
  who's there. Filterable by company, bin, and group. No coordinates needed —
  city names are geocoded automatically and cached.
- **Dashboard** — network size, top companies/cities, recent sends, upcoming drips.
- **Private by construction** — Supabase row-level security on every table; Google
  login via Supabase Auth.

## Stack

| Layer | Choice |
|---|---|
| Frontend | Vite + React + TypeScript + Tailwind (blue business theme) |
| Backend | Supabase — Postgres (RLS), Auth (Google), Edge Functions |
| Email | Gmail API, sent as the signed-in user |
| AI | Anthropic API (`claude-opus-4-8`) from the `draft-email` edge function |
| Scheduling | pg_cron + pg_net → `process-campaigns` edge function |
| Map | Leaflet + CARTO/OSM tiles (lazy-loaded); Open-Meteo geocoder (keyless) |

```
supabase/
  migrations/0001_init.sql      schema, RLS, triggers, cron snippet
  migrations/0002_city_locations.sql   geocoding cache for the map
  functions/
    _shared/                    cors, google (token refresh + send), templates
    gmail-send/                 send one email now
    draft-email/                Claude-drafted subject+body
    process-campaigns/          send all due drip emails (cron or manual)
src/
  lib/                          supabase client, types, csv mapping, templates
  hooks/useAuth.tsx             Google OAuth (+ stores refresh token)
  components/                   ui primitives, layout, compose + import modals
  pages/                        Dashboard, Contacts, ContactDetail, BinsGroups,
                                Campaigns, CampaignDetail, Profile, Settings, Login
```

---

## Setup

### 1. Supabase project

1. Create a project at [supabase.com](https://supabase.com).
2. Apply the schema: either `supabase db push` (with the CLI linked), or paste
   each file in `supabase/migrations/` (in order) into **SQL Editor → Run**.

### 2. Google Cloud (OAuth + APIs)

1. In [Google Cloud Console](https://console.cloud.google.com), create a project and
   **enable the Gmail API and the People API** (APIs & Services → Library).
2. Configure the **OAuth consent screen**; add the scopes
   `.../auth/gmail.send`, `.../auth/gmail.readonly`, `.../auth/contacts.readonly`
   and `.../auth/calendar.readonly`; add yourself as a test user. Also enable the
   **Google Calendar API** in the API library.
   > While the consent screen is in *Testing* mode, Google expires refresh tokens
   > after 7 days — fine for trying it out, but **publish the app** for real use
   > (or just re-sign-in when sending starts failing).
3. Create an **OAuth client ID** (type: Web application) with the authorized
   redirect URI: `https://YOUR-PROJECT-REF.supabase.co/auth/v1/callback`
4. In Supabase **Dashboard → Authentication → Providers → Google**, paste the client
   ID and secret and enable the provider. Add your dev URL (`http://localhost:5173`)
   to **Authentication → URL Configuration → Redirect URLs**.

### 3. Edge functions

```sh
supabase functions deploy gmail-send
supabase functions deploy draft-email
supabase functions deploy process-campaigns

supabase secrets set \
  GOOGLE_CLIENT_ID="..." \
  GOOGLE_CLIENT_SECRET="..." \
  ANTHROPIC_API_KEY="sk-ant-..." \
  CRON_SECRET="any-long-random-string"
```

### 4. Scheduled drip sending (optional but recommended)

Enable the `pg_cron` and `pg_net` extensions (Dashboard → Database → Extensions),
then run the commented `cron.schedule(...)` snippet at the bottom of
`0001_init.sql` with your project ref, anon key, and `CRON_SECRET` filled in.
Without cron you can still send due emails anytime with the **Process due now**
button on any campaign.

### 5. Frontend

```sh
cp .env.example .env    # fill in VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY
npm install
npm run dev             # http://localhost:5173
```

---

## How the pieces fit

- **Sign-in = permission.** The Google login requests `gmail.send` +
  `contacts.readonly` with offline access; the refresh token is stored in
  `google_tokens` (RLS-protected) so edge functions can send drip emails while
  you’re not in the app.
- **Bins are exclusive by schema** — a single `bin_id` column on `contacts`.
  Groups are a join table, so a person can carry any number of group tags.
- **Custom categories** live in `contacts.custom` (JSONB) with the list of defined
  categories in `field_defs` — add a new category once, it appears on every contact.
- **Drip scheduling is precomputed**: creating a campaign writes one
  `campaign_recipients` row per person with `scheduled_at = start + position × interval`.
  The processor is idempotent and only touches `pending` rows in `active` campaigns,
  so cron and the manual button can never double-send.
- **AI drafts** are built server-side from your profile + the contact’s fields,
  notes, custom categories, and prior email history to that person.
- **Gmail discovery is conservative by design.** Candidates come primarily from
  your *sent* mail — if you wrote to someone, it was a real conversation. Inbox
  senders are included too but automated addresses (no-reply, notifications,
  newsletters, receipts, unsubscribe/robot local parts like questions@, about@,
  staff@…), relay-only domains (`*.craigslist.org` reply addresses, FollowUpThen)
  and Gmail's promotions/social/updates categories are filtered out, and nothing
  is saved until you confirm the list.
- **Signature harvesting reads a bounded number of bodies.** During a scan, the
  *newest message from each person* is read to parse the signature block for
  phones and a city — capped (25 for existing-contact backfill, 80 per import),
  fills blanks only, never overwrites, and every ingested value is logged in the
  contact's notes as `From email signature (their@email)` so you always know the
  source. Fax numbers, dates, and company/credential lines ("Jane Doe, MD") are
  recognized and skipped.
- **Large networks are fully loaded — and cached.** Supabase returns at most
  1,000 rows per request; every read of a table that can outgrow that (contacts,
  group memberships, campaign recipients, email log) pages through in 1,000-row
  chunks, so 3,000+ contacts show up everywhere — lists, dashboard counts, the
  map, import dedupe, and the Chrome extension. Contacts, bins, groups and
  memberships load once into a shared in-memory cache; switching pages renders
  instantly from it. Every write in the app refreshes the cache immediately,
  and a background refresh runs when it's over a minute old (so contacts added
  by the Chrome extension appear without a reload). Import dedupe and Settings
  sync/export still read the database directly — correctness over speed there.
- **Activity sync is read-only and client-side.** “Sync activity” reads recent
  Gmail headers (never bodies) and Calendar events in your browser using your
  login token, then writes only two timestamps per contact: `last_email_at` and
  `last_meeting_at`. “Last spoke” = most recent of those plus app sends.
- **Merging keeps everything.** The oldest record survives; group tags, campaign
  spots and email history are re-pointed to it; notes are concatenated; activity
  dates take the most recent. Only truly conflicting field values (two different
  phone numbers, two bins…) require a human pick.
- **Map geocoding is one lookup per city, ever.** The first time a new city name
  appears on any contact, the app asks the (free, keyless) Open-Meteo geocoder for
  candidates and caches the winner in `city_locations`. Ambiguous names resolve to
  the biggest place (“Vancouver” → Vancouver BC, not Vancouver WA) unless a hint
  says otherwise — the contact’s country field, or a suffix like “Vancouver, WA”.
  Anything that matched wrong can be re-pointed (or hidden) in the map’s
  **Manage locations** panel; manual picks are never overwritten. Contacts with no
  city simply stay off the map and are counted under it.

## Chrome extension (in `extension/`)

A Manifest V3 extension (plain JS, no build step) that puts Lightweight inside
LinkedIn:

- **Profile sidebar** — on any `linkedin.com/in/…` page, a floating panel shows
  whether the person is in your contacts, what's on file vs what LinkedIn says
  now (current role from their *experience list*, never the headline), their
  schools and past companies, when you last spoke, and your notes. It knows
  your own profile and shows a "that's you" card instead of offering to add
  yourself. One-click **Add to Lightweight** captures: name, current title +
  company, city, country, email and website when shared with connections
  (email auto-bucketed work/personal), Industry + **all schools** + past
  companies as custom categories, and an About + experience + education digest
  in notes. **Update from this profile** refreshes title/company and fills any
  blank fields — it never overwrites data you already have. Profile lookups
  only run while the panel is open, are cached per profile, and fall back to
  page-visible data if the endpoints are unavailable.
- **Connections sync** — from the same panel, "Sync connections" walks your own
  connections through your logged-in LinkedIn session and shows a review list of
  **detected job changes** (old → new, pre-checked) plus new people (unchecked)
  before anything is written. Headlines are treated as unreliable: they act only
  as a *change detector* (a clean "Title at Company" headline disagreeing with
  what's on file), and every suspected change is **verified against the person's
  full profile — the real experience section — before an update is proposed**
  (capped at `VERIFY_CAP` full-profile reads per run). Joke headlines never
  become job titles; for new people, unparseable headlines are stored as a note
  instead of a title. Trade-off: someone whose headline never mentions their job
  won't be flagged by sync — they're caught when you visit their profile.

**Install:** `chrome://extensions` → enable *Developer mode* → *Load unpacked* →
pick the `extension/` folder. Then open the Lightweight web app while signed in —
a bridge script hands your session to the extension automatically (the popup
shows "connected"). Now browse LinkedIn.

**Notes & caveats**

- The extension shares the web app's Supabase session. If the web app ever signs
  you out unexpectedly, just sign in again with the app open.
- `extension/config.js` holds the Supabase URL/anon key and app URL. If you
  deploy the app somewhere other than `localhost:5173`, update `APP_URL` and add
  the new origin to the `content_scripts` matches in `manifest.json`.
- Connections sync uses LinkedIn's internal (unofficial) API through your own
  session — the same mechanism tools like Mesh/Clay use. LinkedIn can change or
  rate-limit it at any time, and automated collection is against LinkedIn's ToS;
  the sync is built to look and behave like a person scrolling their own
  connections page: ~40 profiles per request with randomized 0.6–1.2 s pauses,
  a 30 s back-off-and-retry on throttling (a second throttle stops the run but
  keeps what was already fetched as a partial result you can still apply), a
  hard stop on a block/challenge response, an 8-hour cooldown between runs
  (override available), and a 3,000-connection cap per run (`MAX_CONNECTIONS`
  and `SYNC_COOLDOWN_HOURS` in `extension/config.js`). If it ever fails
  outright, the panel points you at the official CSV export import as the
  fallback.
- Profile-page scraping is best-effort: LinkedIn's DOM changes; if the headline
  can't be read, the panel still works with what it has.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Blank screen / “connect Supabase” screen on start | `.env` is missing or empty — copy `.env.example` to `.env`, fill in the two values, restart `npm run dev` (Vite reads .env only on startup). |
| “Gmail is not connected” when sending | Sign out/in again (Settings → Reconnect Google) — the consent screen must show and grant offline access. |
| Sends fail after ~a week in dev | Testing-mode refresh tokens expire — publish the Google OAuth app. |
| Google import says session expired | The short-lived Google token is gone; reconnect Google and retry. |
| AI draft returns an error | Check `ANTHROPIC_API_KEY` secret and function logs (`supabase functions logs draft-email`). |
| Drips not sending | Is the campaign **active**? Is cron scheduled? Try **Process due now** and check `supabase functions logs process-campaigns`. |
| “Scan Gmail” / “Sync activity” asks to reconnect | The read scopes were added after your last sign-in — sign in with Google again and approve them. |
| Extension says “not connected” after signing in | Refresh the Lightweight tab — tabs opened before the extension was installed/reloaded aren't bridged. The tab's console logs “session captured” when the handoff works. Then “Check again” in the popup. |
| Gmail scan misses someone | Only recent mail is scanned (~300 sent + ~300 inbox). Email them once and rescan, or add them manually. |
| A city landed in the wrong place on the map | Map → **Manage locations** → pick the right candidate or search for it. |
| Contacts missing from the map | They have no city, or their city couldn’t be matched — the note under the map counts both, and “fix locations” opens the panel. |
