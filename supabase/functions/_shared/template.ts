/** Friendly aliases so [name], [firm] etc. work like {{full_name}}, {{company}}. */
const TOKEN_ALIASES: Record<string, string> = {
  name: "full_name",
  first: "first_name",
  firstname: "first_name",
  last: "last_name",
  lastname: "last_name",
  firm: "company",
  role: "title",
};

/**
 * Render templates. Three token styles: {{first_name}}, [name], {statement}.
 * Keys come from the contact + sender profile + per-recipient merge_vars;
 * unknown placeholders render as "". MUST stay in sync with src/lib/template.ts.
 */
export function renderTemplate(tpl: string, vars: Record<string, string | null | undefined>): string {
  const lookup = (key: string) => {
    const k = key.trim();
    return (vars[k] ?? vars[TOKEN_ALIASES[k]] ?? "") as string;
  };
  return tpl
    .replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k: string) => lookup(k))
    .replace(/\[([\w.]+)\]/g, (_, k: string) => lookup(k))
    .replace(/\{([\w.]+)\}/g, (_, k: string) => lookup(k));
}

// deno-lint-ignore no-explicit-any
export function templateVars(contact: any, profile: any): Record<string, string> {
  const custom = (contact?.custom ?? {}) as Record<string, string>;
  return {
    ...custom,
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
