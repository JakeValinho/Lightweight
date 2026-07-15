import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

/**
 * True once .env has real Supabase credentials. When false the app renders
 * a setup screen instead of crashing — never throw at module load, it
 * blanks the whole page before React can render anything.
 */
export const isSupabaseConfigured = Boolean(url && anonKey);

export const supabase = createClient(
  url || "https://placeholder.supabase.co",
  anonKey || "placeholder-anon-key",
);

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
