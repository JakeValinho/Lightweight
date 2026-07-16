import type { Contact, Profile } from "./types";

export const TEMPLATE_PLACEHOLDERS = [
  "first_name",
  "last_name",
  "full_name",
  "company",
  "title",
  "city",
  "email",
  "my_name",
] as const;

/** Friendly aliases so [name], [firm] etc. work like {{full_name}}, {{company}}. */
export const TOKEN_ALIASES: Record<string, string> = {
  name: "full_name",
  first: "first_name",
  firstname: "first_name",
  last: "last_name",
  lastname: "last_name",
  firm: "company",
  role: "title",
};

/** Supports three token styles: {{first_name}}, [name], and {statement}. */
export function renderTemplate(
  tpl: string,
  vars: Record<string, string | null | undefined>,
): string {
  const lookup = (key: string) => {
    const k = key.trim();
    return (vars[k] ?? vars[TOKEN_ALIASES[k]] ?? "") as string;
  };
  return tpl
    .replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k: string) => lookup(k))
    .replace(/\[([\w.]+)\]/g, (_, k: string) => lookup(k))
    .replace(/\{([\w.]+)\}/g, (_, k: string) => lookup(k));
}

const TOKEN_RE = /\{\{\s*([\w.]+)\s*\}\}|\[([\w.]+)\]|\{([\w.]+)\}/g;

/** Contact-backed template tokens (post-alias) → the contact column they read. */
export const CONTACT_TOKEN_FIELDS: Record<string, string> = {
  first_name: "first_name",
  last_name: "last_name",
  full_name: "full_name", // derived; filling it writes first/last
  email: "email",
  company: "company",
  title: "title",
  city: "city",
};

export interface TemplateTokens {
  /** contact-backed tokens used in the template (canonical names) */
  known: string[];
  /** everything else — per-recipient custom fields like "statement" */
  custom: string[];
}

export function extractTokens(...texts: string[]): TemplateTokens {
  const known = new Set<string>();
  const custom = new Set<string>();
  for (const text of texts) {
    for (const m of text.matchAll(TOKEN_RE)) {
      const raw = (m[1] ?? m[2] ?? m[3]).trim();
      const canonical = TOKEN_ALIASES[raw] ?? raw;
      if (canonical.startsWith("my_")) continue; // sender-side, from profile
      if (CONTACT_TOKEN_FIELDS[canonical]) known.add(canonical);
      else custom.add(raw);
    }
  }
  return { known: [...known], custom: [...custom] };
}

export function templateVars(
  contact: Partial<Contact> | null,
  profile: Partial<Profile> | null,
): Record<string, string> {
  return {
    ...((contact?.custom ?? {}) as Record<string, string>),
    first_name: contact?.first_name ?? "",
    last_name: contact?.last_name ?? "",
    full_name: [contact?.first_name, contact?.last_name].filter(Boolean).join(" "),
    email: contact?.email ?? "",
    company: contact?.company ?? "",
    title: contact?.title ?? "",
    city: contact?.city ?? "",
    my_name: profile?.full_name ?? "",
  };
}
