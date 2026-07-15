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

export function guessMapping(headers: string[]): Record<string, ColumnTarget> {
  const mapping: Record<string, ColumnTarget> = {};
  const used = new Set<ContactFieldKey>();
  for (const header of headers) {
    const normalized = header.trim().toLowerCase();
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
