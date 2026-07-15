import { useState } from "react";
import { Network } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { Button } from "../components/ui";

export default function Login() {
  const { signInWithGoogle } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSignIn() {
    setBusy(true);
    setError(null);
    try {
      await signInWithGoogle();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sign-in failed");
      setBusy(false);
    }
  }

  return (
    <div className="flex h-full items-center justify-center bg-slate-900 px-4">
      <div className="w-full max-w-sm rounded-xl bg-white p-8 shadow-2xl">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-blue-600">
            <Network className="h-6 w-6 text-white" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900">Lightweight</h1>
            <p className="mt-1 text-sm text-slate-500">
              Your personal network, organized — contacts, bins, groups and
              drip outreach through your own Gmail.
            </p>
          </div>
        </div>

        <Button className="w-full py-2" onClick={() => void handleSignIn()} busy={busy}>
          Continue with Google
        </Button>
        {error && <p className="mt-3 text-center text-sm text-red-600">{error}</p>}

        <p className="mt-4 text-center text-xs text-slate-400">
          Google sign-in also connects Gmail (send + read), Google Contacts and
          Calendar (read) — so the app can find people you actually talk to,
          send email on your behalf, and show when you last spoke.
        </p>
      </div>
    </div>
  );
}
