import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!url || !anonKey) {
  throw new Error(
    "Missing VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY — copy .env.example to .env and fill it in.",
  );
}

export const supabase = createClient(url, anonKey);

/** Call a Supabase Edge Function with the current session's JWT. */
export async function callFunction<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    // Edge functions return {error} JSON with non-2xx; surface that message.
    const ctx = (error as { context?: Response }).context;
    if (ctx) {
      try {
        const parsed = await ctx.json();
        if (parsed?.error) throw new Error(parsed.error);
      } catch (e) {
        if (e instanceof Error && e.message !== "Unexpected end of JSON input") throw e;
      }
    }
    throw new Error(error.message ?? "Edge function call failed");
  }
  if (data?.error) throw new Error(data.error);
  return data as T;
}
