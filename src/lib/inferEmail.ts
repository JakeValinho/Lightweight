// Email inference: propose likely addresses for contacts that have a name +
// company but no email. Two tiers:
//   1. Learn each company's real format from contacts who DO have a verified
//      email there (jbrown@barclays.com teaches "flast" + the true domain).
//   2. Otherwise guess: first.last @ <company name cleaned into a domain>.
// Every proposal is marked email_inferred=true and explained in a note.
import { isFreemailDomain } from "./people";
import type { Contact } from "./types";

/** "Jean-Paul O'Brien" → "jeanpaul" / "obrien" — ascii letters only. */
export function cleanNamePart(s: string | null | undefined): string {
  return (s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");
}

interface NameParts {
  f: string;
  l: string;
}

export const PATTERNS: {
  id: string;
  label: string;
  needsLast: boolean;
  render: (p: NameParts) => string;
}[] = [
  { id: "first.last", label: "first.last", needsLast: true, render: ({ f, l }) => `${f}.${l}` },
  { id: "flast", label: "first initial + last", needsLast: true, render: ({ f, l }) => `${f[0] ?? ""}${l}` },
  { id: "firstlast", label: "firstlast", needsLast: true, render: ({ f, l }) => `${f}${l}` },
  { id: "first_last", label: "first_last", needsLast: true, render: ({ f, l }) => `${f}_${l}` },
  { id: "first-last", label: "first-last", needsLast: true, render: ({ f, l }) => `${f}-${l}` },
  { id: "f.last", label: "f.last", needsLast: true, render: ({ f, l }) => `${f[0] ?? ""}.${l}` },
  { id: "firstl", label: "first + last initial", needsLast: true, render: ({ f, l }) => `${f}${l[0] ?? ""}` },
  { id: "last.first", label: "last.first", needsLast: true, render: ({ f, l }) => `${l}.${f}` },
  { id: "lastf", label: "last + first initial", needsLast: true, render: ({ f, l }) => `${l}${f[0] ?? ""}` },
  { id: "first", label: "first name only", needsLast: false, render: ({ f }) => f },
];

/** Which known pattern produced this email's local part, if any. */
export function detectPattern(
  email: string,
  first: string | null,
  last: string | null,
): string | null {
  const local = email.split("@")[0]?.toLowerCase().replace(/\d+$/, "") ?? "";
  const f = cleanNamePart(first);
  const l = cleanNamePart(last);
  if (!f || !local) return null;
  for (const p of PATTERNS) {
    if (p.needsLast && !l) continue;
    if (p.render({ f, l }) === local) return p.id;
  }
  return null;
}

export function companyKey(company: string): string {
  return company.trim().toLowerCase().replace(/\s+/g, " ");
}

/** "Barclays PLC" → "barclays.com"; "Goldman Sachs & Co." → "goldmansachs.com". */
export function guessDomainFromCompany(company: string): string | null {
  let s = company.toLowerCase().trim();
  for (;;) {
    const next = s
      .replace(
        /[\s,.]*(&\s*co\.?|inc\.?|incorporated|llc|l\.l\.c\.|llp|lp|ltd\.?|limited|plc|corp\.?|corporation|co\.?|company)$/i,
        "",
      )
      .trim();
    if (next === s) break;
    s = next;
  }
  const cleaned = s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]/g, "");
  return cleaned ? `${cleaned}.com` : null;
}

interface CompanyFormat {
  domain: string;
  pattern: string | null; // null = domain known, format not detected
}

function topKey<K>(counts: Map<K, number>): K | null {
  let best: K | null = null;
  let n = -1;
  for (const [k, c] of counts) {
    if (c > n) {
      n = c;
      best = k;
    }
  }
  return best;
}

/** company → the format its real (non-inferred, non-freemail) emails follow. */
export function learnCompanyFormats(contacts: Contact[]): Map<string, CompanyFormat> {
  const acc = new Map<string, { domains: Map<string, number>; patterns: Map<string, number> }>();
  for (const c of contacts) {
    if (!c.email || c.email_inferred || !c.company?.trim()) continue;
    const domain = c.email.split("@")[1]?.toLowerCase();
    if (!domain || isFreemailDomain(domain)) continue;
    const key = companyKey(c.company);
    let entry = acc.get(key);
    if (!entry) {
      entry = { domains: new Map(), patterns: new Map() };
      acc.set(key, entry);
    }
    entry.domains.set(domain, (entry.domains.get(domain) ?? 0) + 1);
    const pattern = detectPattern(c.email, c.first_name, c.last_name);
    if (pattern) entry.patterns.set(pattern, (entry.patterns.get(pattern) ?? 0) + 1);
  }
  const out = new Map<string, CompanyFormat>();
  for (const [key, entry] of acc) {
    const domain = topKey(entry.domains);
    if (domain) out.set(key, { domain, pattern: topKey(entry.patterns) });
  }
  return out;
}

export interface EmailProposal {
  contact: Contact;
  email: string;
  method: "teammate-pattern" | "teammate-domain" | "guessed";
  methodText: string; // human explanation, reused in the contact note
  conflict: string | null; // set when the address is already taken
}

export interface InferResult {
  proposals: EmailProposal[];
  noCompany: Contact[];
  noName: Contact[];
}

export function inferEmails(contacts: Contact[]): InferResult {
  const formats = learnCompanyFormats(contacts);
  const taken = new Set(
    contacts.map((c) => c.email?.toLowerCase()).filter(Boolean) as string[],
  );

  const proposals: EmailProposal[] = [];
  const noCompany: Contact[] = [];
  const noName: Contact[] = [];

  for (const c of contacts) {
    if (c.email) continue;
    if (!c.company?.trim()) {
      noCompany.push(c);
      continue;
    }
    const f = cleanNamePart(c.first_name);
    const l = cleanNamePart(c.last_name);
    if (!f || !l) {
      noName.push(c);
      continue;
    }

    const format = formats.get(companyKey(c.company));
    let email: string;
    let method: EmailProposal["method"];
    let methodText: string;
    if (format) {
      const pattern = PATTERNS.find((p) => p.id === format.pattern) ?? PATTERNS[0];
      email = `${pattern.render({ f, l })}@${format.domain}`;
      if (format.pattern) {
        method = "teammate-pattern";
        methodText = `matched the “${pattern.label}” format your other ${c.company} contacts use (@${format.domain})`;
      } else {
        method = "teammate-domain";
        methodText = `used @${format.domain} from your other ${c.company} contacts, with the default first.last format`;
      }
    } else {
      const domain = guessDomainFromCompany(c.company);
      if (!domain) {
        noCompany.push(c);
        continue;
      }
      email = `${f}.${l}@${domain}`;
      method = "guessed";
      methodText = `guessed from name + company (${c.company} → @${domain})`;
    }

    let conflict: string | null = null;
    if (taken.has(email)) conflict = "address already belongs to another contact";
    else taken.add(email);

    proposals.push({ contact: c, email, method, methodText, conflict });
  }

  return { proposals, noCompany, noName };
}
