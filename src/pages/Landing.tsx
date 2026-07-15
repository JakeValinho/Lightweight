import { useState } from "react";
import {
  Boxes,
  Clock,
  Inbox,
  Mail,
  MapPin,
  Network,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { Button } from "../components/ui";

const FEATURES = [
  {
    icon: Inbox,
    title: "Bring everyone in",
    text: "Import a CSV or Google Contacts — or scan your Gmail and pull in the people you actually talk to, automated senders filtered out.",
  },
  {
    icon: Boxes,
    title: "Bins & groups",
    text: "Sort people into exclusive bins anchored on what they share (“People in Vancouver”), then tag freely inside — analysts, VPs, alumni.",
  },
  {
    icon: MapPin,
    title: "Your network on a map",
    text: "City bubbles show where your people live and work. No coordinates needed — city names are matched automatically, and you can correct any of them.",
  },
  {
    icon: Sparkles,
    title: "AI-drafted emails",
    text: "Tell it once who you are and what you're after. Drafts are written from your story plus everything you know about the person.",
  },
  {
    icon: Mail,
    title: "Drip campaigns",
    text: "Email a team one person at a time, spaced days apart, from your own Gmail — outreach that never reads like a blast.",
  },
  {
    icon: Clock,
    title: "Never lose touch",
    text: "Syncs your last email and last meeting with each person. Sort by who's gone quiet the longest and fix it.",
  },
];

const STEPS = [
  {
    n: "1",
    title: "Sign in with Google",
    text: "One sign-in connects Gmail, Contacts and Calendar — that's the whole setup.",
  },
  {
    n: "2",
    title: "Import & organize",
    text: "Pull people in from Gmail, CSV or Google Contacts, then shape your network with bins, groups and custom categories.",
  },
  {
    n: "3",
    title: "Reach out, thoughtfully",
    text: "AI drafts that sound like you, sent from your own Gmail — one-off or dripped over weeks.",
  },
];

export default function Landing() {
  const { signInWithGoogle } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signIn() {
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
    <div className="min-h-full overflow-y-auto bg-white">
      {/* Nav */}
      <header className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-md bg-blue-600">
            <Network className="h-4.5 w-4.5 text-white" />
          </div>
          <span className="text-sm font-bold text-slate-900">Lightweight</span>
        </div>
        <Button variant="secondary" onClick={() => void signIn()} busy={busy}>
          Sign in
        </Button>
      </header>

      {/* Hero */}
      <section className="bg-slate-900">
        <div className="mx-auto max-w-5xl px-6 py-20 text-center">
          <p className="mb-3 text-xs font-semibold uppercase tracking-widest text-blue-400">
            Personal relationship manager
          </p>
          <h1 className="mx-auto max-w-2xl text-4xl font-bold leading-tight text-white">
            Your network, actually managed.
          </h1>
          <p className="mx-auto mt-4 max-w-xl text-base text-slate-300">
            From school to job hunt to career — one lightweight place to organize everyone
            you know, see where they are, and stay in touch through your own Gmail.
          </p>
          <div className="mt-8 flex flex-col items-center gap-3">
            <Button className="px-6 py-2.5 text-base" onClick={() => void signIn()} busy={busy}>
              Continue with Google
            </Button>
            {error && <p className="text-sm text-red-400">{error}</p>}
            <p className="max-w-md text-xs text-slate-500">
              Connects Gmail (send + read), Contacts and Calendar so the app can find your
              real conversations, send email as you, and show when you last spoke.
            </p>
          </div>
        </div>
      </section>

      {/* Features */}
      <section className="mx-auto max-w-5xl px-6 py-16">
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <div key={title} className="rounded-lg border border-slate-200 p-5">
              <div className="mb-3 flex h-9 w-9 items-center justify-center rounded-md bg-blue-50">
                <Icon className="h-4.5 w-4.5 text-blue-700" />
              </div>
              <h3 className="mb-1 text-sm font-semibold text-slate-900">{title}</h3>
              <p className="text-sm leading-relaxed text-slate-500">{text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* How it works */}
      <section className="border-y border-slate-200 bg-slate-50">
        <div className="mx-auto max-w-5xl px-6 py-16">
          <h2 className="mb-10 text-center text-2xl font-bold text-slate-900">
            How it works
          </h2>
          <div className="grid gap-8 sm:grid-cols-3">
            {STEPS.map((s) => (
              <div key={s.n} className="text-center">
                <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-blue-600 text-base font-bold text-white">
                  {s.n}
                </div>
                <h3 className="mb-1 text-sm font-semibold text-slate-900">{s.title}</h3>
                <p className="mx-auto max-w-60 text-sm text-slate-500">{s.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Bottom CTA + trust */}
      <section className="mx-auto max-w-5xl px-6 py-16 text-center">
        <h2 className="text-2xl font-bold text-slate-900">
          Start with the people already in your inbox.
        </h2>
        <p className="mx-auto mt-2 max-w-lg text-sm text-slate-500">
          Sign in, scan your Gmail, and your real network is a click away.
        </p>
        <div className="mt-6">
          <Button className="px-6 py-2.5 text-base" onClick={() => void signIn()} busy={busy}>
            Continue with Google
          </Button>
        </div>
        <div className="mx-auto mt-10 flex max-w-lg items-start justify-center gap-2 text-left">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <p className="text-xs text-slate-400">
            Self-hosted and private: your data lives in your own Supabase project, protected
            by row-level security, and every email is sent from your own Gmail account.
          </p>
        </div>
      </section>

      <footer className="border-t border-slate-200 py-6 text-center text-xs text-slate-400">
        Lightweight — personal relationship manager
      </footer>
    </div>
  );
}
