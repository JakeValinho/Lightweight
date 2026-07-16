// Heuristics for turning raw email data into people.

/** Common consumer mail domains → "personal"; anything else → "work". */
const FREEMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.ca",
  "yahoo.co.uk",
  "hotmail.com",
  "hotmail.co.uk",
  "outlook.com",
  "live.com",
  "live.ca",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "msn.com",
  "ymail.com",
  "gmx.com",
  "gmx.net",
  "mail.com",
  "hey.com",
  "fastmail.com",
  "zoho.com",
  "yandex.com",
  "qq.com",
  "163.com",
  "126.com",
  "shaw.ca",
  "telus.net",
  "rogers.com",
  "sympatico.ca",
  "comcast.net",
  "verizon.net",
  "att.net",
  "sbcglobal.net",
]);

export function guessEmailType(email: string): "work" | "personal" {
  const domain = email.split("@")[1]?.toLowerCase() ?? "";
  return FREEMAIL_DOMAINS.has(domain) ? "personal" : "work";
}

/** A gmail.com address teaches you nothing about a company's email format. */
export function isFreemailDomain(domain: string): boolean {
  return FREEMAIL_DOMAINS.has(domain.toLowerCase());
}

/**
 * "jake.valinho@x.com" / "jake_valinho99@x.com" / "jake-valinho@x.com"
 * → { first: "Jake", last: "Valinho" }. Only fires when the local part
 * splits into exactly two alphabetic chunks — anything murkier returns null
 * rather than inventing a wrong name.
 */
export function guessNameFromEmail(
  email: string,
): { first: string; last: string } | null {
  const local = email.split("@")[0];
  if (!local) return null;
  const parts = local
    .replace(/\d+$/, "") // trailing digits: jake.valinho99
    .split(/[._-]/)
    .filter((p) => /^[a-z]{2,}$/i.test(p));
  if (parts.length !== 2) return null;
  const cap = (s: string) => s[0].toUpperCase() + s.slice(1).toLowerCase();
  return { first: cap(parts[0]), last: cap(parts[1]) };
}

/** "Jane van der Berg" → { first: "Jane van der", last: "Berg" } */
export function splitDisplayName(
  name: string,
): { first: string | null; last: string | null } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { first: null, last: null };
  if (parts.length === 1) return { first: parts[0], last: null };
  return { first: parts.slice(0, -1).join(" "), last: parts[parts.length - 1] };
}
