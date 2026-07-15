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
  "my_headline",
] as const;

export function renderTemplate(
  tpl: string,
  vars: Record<string, string | null | undefined>,
): string {
  return tpl.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key: string) => vars[key] ?? "");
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
    my_headline: profile?.headline ?? "",
  };
}
