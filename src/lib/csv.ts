// CSV column auto-mapping for contact import.
export const CONTACT_FIELDS = [
  { key: "first_name", label: "First name" },
  { key: "last_name", label: "Last name" },
  { key: "email", label: "Email (primary)" },
  { key: "phone", label: "Phone (primary)" },
  { key: "email_work", label: "Work email" },
  { key: "email_personal", label: "Personal email" },
  { key: "phone_work", label: "Work phone" },
  { key: "phone_personal", label: "Personal phone" },
  { key: "company", label: "Company" },
  { key: "title", label: "Title" },
  { key: "city", label: "City" },
  { key: "country", label: "Country" },
  { key: "linkedin_url", label: "LinkedIn URL" },
  { key: "website", label: "Website" },
  { key: "notes", label: "Notes" },
] as const;

export type ContactFieldKey = (typeof CONTACT_FIELDS)[number]["key"];
/** "" = skip column, "custom" = store under the header name in contact.custom */
export type ColumnTarget = ContactFieldKey | "custom" | "";

const HEADER_ALIASES: Record<string, ContactFieldKey> = {
  // Google Contacts CSV export
  "organization 1 - name": "company",
  "organization 1 - title": "title",
  "address 1 - city": "city",
  "website 1 - value": "website",
  // Outlook CSV export ("job title" is already aliased below)
  "e-mail address": "email",
  "mobile phone": "phone",
  "business city": "city",
  "home city": "city",
  "business country/region": "country",
  "home country/region": "country",
  "web page": "website",
  "first name": "first_name",
  firstname: "first_name",
  "given name": "first_name",
  first: "first_name",
  "last name": "last_name",
  lastname: "last_name",
  "family name": "last_name",
  surname: "last_name",
  last: "last_name",
  email: "email",
  "email address": "email",
  "e-mail": "email",
  "e-mail 1 - value": "email",
  "work email": "email_work",
  "business email": "email_work",
  "company email": "email_work",
  "email 2": "email_work",
  "personal email": "email_personal",
  "home email": "email_personal",
  phone: "phone",
  "phone number": "phone",
  mobile: "phone",
  "phone 1 - value": "phone",
  "work phone": "phone_work",
  "office phone": "phone_work",
  "business phone": "phone_work",
  "home phone": "phone_personal",
  "personal phone": "phone_personal",
  "cell phone": "phone_personal",
  company: "company",
  organization: "company",
  organisation: "company",
  employer: "company",
  "organization name": "company",
  title: "title",
  "job title": "title",
  position: "title",
  role: "title",
  "organization title": "title",
  city: "city",
  town: "city",
  location: "city",
  country: "country",
  linkedin: "linkedin_url",
  "linkedin url": "linkedin_url",
  "linkedin profile": "linkedin_url",
  website: "website",
  url: "website",
  notes: "notes",
  note: "notes",
};

/** How many cells in this row look like recognizable contact column names? */
function headerScore(cells: string[]): number {
  let score = 0;
  for (const cell of cells) {
    const n = cell.trim().toLowerCase();
    if (!n) continue;
    if (n in HEADER_ALIASES || CONTACT_FIELDS.some((f) => f.key === n)) score++;
  }
  return score;
}

/**
 * Some exports put junk above the real header — LinkedIn's Connections.csv
 * starts with a "Notes:" line and a paragraph about missing emails. Given the
 * file's rows parsed without headers, return the index of the actual header
 * row: the first row (within the first `scanLimit`) where at least two cells
 * are recognizable column names. Falls back to 0 (first row) for files whose
 * headers we don't recognize at all.
 */
export function findHeaderRow(rows: string[][], scanLimit = 10): number {
  for (let i = 0; i < Math.min(rows.length, scanLimit); i++) {
    if (headerScore(rows[i]) >= 2) return i;
  }
  return 0;
}

export function guessMapping(
  headers: string[],
  overrides: Record<string, ColumnTarget> = {},
): Record<string, ColumnTarget> {
  const mapping: Record<string, ColumnTarget> = {};
  const used = new Set<ContactFieldKey>();
  for (const header of headers) {
    const normalized = header.trim().toLowerCase();
    // Preset overrides win — they can also force "skip" ("") or "custom"
    if (normalized in overrides) {
      const target = overrides[normalized];
      if (target === "" || target === "custom") {
        mapping[header] = target;
        continue;
      }
      if (!used.has(target)) {
        mapping[header] = target;
        used.add(target);
        continue;
      }
      mapping[header] = "";
      continue;
    }
    const direct = HEADER_ALIASES[normalized];
    const field =
      direct ??
      (CONTACT_FIELDS.find((f) => f.key === normalized)?.key as ContactFieldKey | undefined);
    if (field && !used.has(field)) {
      mapping[header] = field;
      used.add(field);
    } else {
      mapping[header] = "";
    }
  }
  return mapping;
}

/* ── Guided import presets (Outlook / LinkedIn exports) ─────────── */

export interface CsvPreset {
  id: "csv" | "linkedin" | "outlook";
  title: string;
  source: "csv" | "linkedin" | "outlook";
  instructions: string[];
  aliases: Record<string, ColumnTarget>;
  note?: string;
  /** Match rows to existing contacts and refresh title/company instead of skipping. */
  updateExisting?: boolean;
}

export const CSV_PRESETS: Record<CsvPreset["id"], CsvPreset> = {
  csv: {
    id: "csv",
    title: "Import contacts from CSV",
    source: "csv",
    instructions: [],
    aliases: {},
  },
  linkedin: {
    id: "linkedin",
    title: "Import LinkedIn connections",
    source: "linkedin",
    instructions: [
      "On LinkedIn: Me → Settings & Privacy → Data privacy → Get a copy of your data.",
      "Download all of it (the full archive) — that's the export that reliably includes Connections.csv.",
      "LinkedIn emails you a download link (minutes to a few hours) — unzip the archive.",
      "Upload the Connections.csv file from it below.",
    ],
    note: "LinkedIn only includes an email when that connection chose to share it — names, companies and positions come through for everyone. The “Notes:” disclaimer LinkedIn puts at the top of the file is handled automatically. Re-import a fresh export any time: people you already have get their job title and company updated instead of being skipped.",
    updateExisting: true,
    aliases: {
      url: "linkedin_url", // in this file the URL column is their profile link
      "email address": "email",
      position: "title",
      "connected on": "custom", // kept as a custom category
      company: "company",
    },
  },
  outlook: {
    id: "outlook",
    title: "Import Outlook contacts",
    source: "outlook",
    instructions: [
      "Go to outlook.com (or outlook.office.com) and open People.",
      "Click Manage contacts → Export contacts, choose All contacts, and Export.",
      "Upload the downloaded CSV below.",
    ],
    aliases: {
      title: "", // Outlook's “Title” is Mr/Ms — not a job title
      "e-mail address": "email",
      "e-mail 2 address": "",
      "e-mail 3 address": "",
      "job title": "title",
      "business phone": "phone_work",
      "home phone": "phone_personal",
      "mobile phone": "phone",
      "business city": "city",
      "home city": "city",
      "web page": "website",
      notes: "notes",
    },
  },
};
