/**
 * Render {{placeholder}} templates. Available keys are built from the
 * contact + the sender's profile; unknown placeholders render as "".
 */
export function renderTemplate(tpl: string, vars: Record<string, string | null | undefined>): string {
  return tpl.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key: string) => vars[key] ?? "");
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
    my_headline: profile?.headline ?? "",
  };
}
