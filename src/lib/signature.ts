// Pull structured facts (phone numbers, location) out of email signatures.
// The Gmail scan feeds message bodies through here so a
// "M: 604-555-0199 · Vancouver, BC" sig block becomes contact fields
// automatically, with the source noted on the contact.

export interface SignatureInfo {
  phone: string | null; // unlabeled number
  phoneWork: string | null; // office / direct / desk / tel
  phoneMobile: string | null; // mobile / cell
  city: string | null;
}

/* ── Gmail payload → plain text ─────────────────────────────────── */

export interface GmailPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPart[];
}

function b64urlDecode(data: string): string {
  const b64 = data.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

function htmlToText(html: string): string {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|table)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&(#39|apos);/gi, "'")
    .replace(/&quot;/gi, '"');
}

/** Best-effort plain text of a Gmail `format=full` message payload. */
export function extractMessageText(payload: GmailPart | undefined): string | null {
  if (!payload) return null;
  const plain: string[] = [];
  const html: string[] = [];
  const walk = (p: GmailPart) => {
    if (p.body?.data) {
      if (p.mimeType?.startsWith("text/plain")) plain.push(b64urlDecode(p.body.data));
      else if (p.mimeType?.startsWith("text/html")) html.push(b64urlDecode(p.body.data));
    }
    for (const child of p.parts ?? []) walk(child);
  };
  try {
    walk(payload);
    if (plain.length > 0) return plain.join("\n");
    if (html.length > 0) return htmlToText(html.join("\n"));
  } catch {
    // malformed base64 etc. — treat as "no readable body"
  }
  return null;
}

/* ── Finding the signature block ────────────────────────────────── */

/** The sender's own text ends where quoted reply/forward history begins. */
function ownText(text: string): string[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const cut = lines.findIndex(
    (l) =>
      l.startsWith(">") ||
      /^On .{0,120} wrote:$/.test(l) ||
      /^-{2,}\s*(Original|Forwarded) Message/i.test(l) ||
      /^From:\s.*@/i.test(l),
  );
  return cut === -1 ? lines : lines.slice(0, cut);
}

/** Lines most likely to be the signature: after a `--` delimiter, else the tail. */
function signatureZone(text: string): string[] {
  const lines = ownText(text);
  for (let i = lines.length - 1; i >= 0 && lines.length - i <= 25; i--) {
    if (/^--\s*$/.test(lines[i])) return lines.slice(i + 1).filter(Boolean);
  }
  return lines.filter(Boolean).slice(-12);
}

/* ── Phones ─────────────────────────────────────────────────────── */

const PHONE_RE = /[+(]?\d[\d ().\/-]{7,18}\d/g;
const MOBILE_LABEL = /\b(mobile|cell|mob|m)\s*[.:#]/i;
const WORK_LABEL = /\b(office|direct|desk|work|tel|ph(one)?|[todp])\s*[.:#]/i;
const FAX_LABEL = /\b(fax|f)\s*[.:#]/i;

function cleanPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return null; // zip codes, dates, extensions
  if (/^(19|20)\d{2}[-/.]/.test(raw.trim())) return null; // date, not a phone
  return raw.trim().replace(/\s+/g, " ");
}

/* ── Location ───────────────────────────────────────────────────── */

const CITY_TOKEN_RE = /^[A-Za-z][A-Za-z .'’-]{1,28}$/;
const REGION_RE = /^[A-Z]{2,3}$/;
// uppercase 2–3 letter tokens that follow a comma but are NOT states/provinces
// (corp suffixes and credentials — "Smith & Jones, LLP", "Jane Doe, MD").
// MD-the-state is sacrificed to avoid turning doctors' names into cities.
const NOT_REGIONS = new Set([
  "LLC", "INC", "LTD", "LLP", "PLC", "LP", "PC", "AG", "BV", "PTY",
  "CPA", "CFA", "MBA", "MD", "PHD", "JD", "ESQ", "RN", "PE",
  "JR", "SR", "II", "III", "IV",
  "CEO", "CTO", "COO", "CFO", "CIO", "VP", "EVP", "SVP",
]);
const COUNTRIES = new Set([
  "usa", "united states", "united states of america", "canada", "uk",
  "united kingdom", "england", "scotland", "wales", "ireland", "australia",
  "new zealand", "france", "germany", "netherlands", "belgium", "switzerland",
  "spain", "italy", "portugal", "sweden", "norway", "denmark", "singapore",
  "hong kong", "japan", "india", "china", "mexico", "brazil", "uae",
]);
// words that mark a token as a company or street, not a city
const NON_CITY_WORDS =
  /\b(bank|capital|group|partners?|corp|company|associates?|advis[oe]rs?|ventures?|consulting|solutions?|technologies|holdings?|securities|university|college|institute|street|avenue|boulevard|suite|floor)\b/i;

/** "123 Main St, Vancouver, BC V6B 1A1" → "Vancouver"; "London, UK" → "London". */
function cityFromLine(line: string): string | null {
  if (/https?:\/\/|www\.|@/.test(line)) return null;
  const tokens = line.split(",").map((t) => t.trim()).filter(Boolean);
  for (let i = 0; i + 1 < tokens.length; i++) {
    const cand = tokens[i];
    if (!CITY_TOKEN_RE.test(cand)) continue;
    if (cand.split(/\s+/).length > 3 || NON_CITY_WORDS.test(cand)) continue;
    const next = tokens[i + 1];
    const [head, ...restParts] = next.split(/\s+/);
    const rest = restParts.join(" ");
    const restIsZip =
      rest === "" || /^(\d{5}(-\d{4})?|[A-Za-z]\d[A-Za-z] ?\d[A-Za-z]\d)$/.test(rest);
    const isRegion = REGION_RE.test(head) && !NOT_REGIONS.has(head) && restIsZip;
    if (isRegion || COUNTRIES.has(next.toLowerCase())) return cand;
  }
  return null;
}

/* ── Putting it together ────────────────────────────────────────── */

/** Extract phones + city from an email body's signature block. */
export function parseSignature(text: string): SignatureInfo | null {
  const info: SignatureInfo = { phone: null, phoneWork: null, phoneMobile: null, city: null };
  for (const line of signatureZone(text)) {
    if (!info.city) info.city = cityFromLine(line);
    // segments: "M: 917-555-2211 | O: (212) 555-4300 / F: (212) 555-4301"
    // (a slash only splits when spaced — "604/555-1234" stays one number)
    for (const seg of line.split(/\s{2,}|[|•·]|\s\/\s/)) {
      if (/https?:\/\/|www\./i.test(seg) || FAX_LABEL.test(seg)) continue;
      for (const m of seg.match(PHONE_RE) ?? []) {
        const v = cleanPhone(m);
        if (!v) continue;
        if (MOBILE_LABEL.test(seg)) info.phoneMobile ??= v;
        else if (WORK_LABEL.test(seg)) info.phoneWork ??= v;
        else info.phone ??= v;
      }
    }
  }
  // the unlabeled slot shouldn't duplicate a labeled number
  const digits = (s: string | null) => s?.replace(/\D/g, "");
  if (
    info.phone &&
    (digits(info.phone) === digits(info.phoneMobile) ||
      digits(info.phone) === digits(info.phoneWork))
  ) {
    info.phone = null;
  }
  if (!info.phone && !info.phoneWork && !info.phoneMobile && !info.city) return null;
  return info;
}

/* ── Applying to a contact ──────────────────────────────────────── */

interface PhoneCityFields {
  phone?: string | null;
  phone_work?: string | null;
  phone_personal?: string | null;
  city?: string | null;
}

/**
 * Fills blanks only — never overwrites data the contact already has.
 * Returns the DB patch plus human-readable entries for the source note.
 */
export function applySignature(
  existing: PhoneCityFields,
  info: SignatureInfo,
): { patch: Record<string, string>; applied: string[] } {
  const patch: Record<string, string> = {};
  const applied: string[] = [];
  if (info.phoneMobile && !existing.phone_personal) {
    patch.phone_personal = info.phoneMobile;
    applied.push(`mobile ${info.phoneMobile}`);
  }
  if (info.phoneWork && !existing.phone_work) {
    patch.phone_work = info.phoneWork;
    applied.push(`office ${info.phoneWork}`);
  }
  const main = info.phone ?? info.phoneMobile ?? info.phoneWork;
  if (main && !existing.phone) {
    patch.phone = main;
    if (!applied.some((a) => a.endsWith(main))) applied.push(`phone ${main}`);
  }
  if (info.city && !existing.city) {
    patch.city = info.city;
    applied.push(`location ${info.city}`);
  }
  return { patch, applied };
}

/** Source line appended to the contact's notes. */
export function signatureNote(applied: string[], fromEmail: string): string {
  return `[${new Date().toLocaleDateString()}] From email signature (${fromEmail}): ${applied.join(" · ")}`;
}
