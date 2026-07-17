import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { clearStore } from "../lib/store";
import { supabase } from "../lib/supabase";

// Extra scopes: send + read Gmail, read Google Contacts, read Calendar.
// (Read scopes power contact discovery and "last spoke" activity sync.)
const GOOGLE_SCOPES = [
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/contacts.readonly",
  "https://www.googleapis.com/auth/calendar.readonly",
].join(" ");

interface AuthContextValue {
  session: Session | null;
  loading: boolean;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  session: null,
  loading: true,
  signInWithGoogle: async () => {},
  signOut: async () => {},
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      // signed out (or session lost) — drop cached rows so nothing leaks
      if (!next) clearStore();
      // Google only returns a refresh token on the consent screen; stash it
      // so edge functions can send Gmail in the background (drip campaigns).
      if (next?.provider_refresh_token && next.user) {
        supabase
          .from("google_tokens")
          .upsert({
            user_id: next.user.id,
            refresh_token: next.provider_refresh_token,
            updated_at: new Date().toISOString(),
          })
          .then(({ error }) => {
            if (error) console.error("Failed to store Google token:", error.message);
          });
      }
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  async function signInWithGoogle() {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        scopes: GOOGLE_SCOPES,
        redirectTo: window.location.origin,
        queryParams: { access_type: "offline", prompt: "consent" },
      },
    });
    if (error) throw error;
  }

  async function signOut() {
    await supabase.auth.signOut();
  }

  return (
    <AuthContext.Provider value={{ session, loading, signInWithGoogle, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  return useContext(AuthContext);
}
