import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import type { Profile } from "../lib/types";
import { useAuth } from "../hooks/useAuth";
import { Button, Card, Field, Input, PageHeader, Spinner, Textarea } from "../components/ui";

export default function ProfilePage() {
  const { session } = useAuth();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!session) return;
    supabase
      .from("profiles")
      .select("*")
      .eq("id", session.user.id)
      .maybeSingle()
      .then(({ data }) => {
        setProfile(
          (data as Profile) ?? {
            id: session.user.id,
            full_name: (session.user.user_metadata?.full_name as string) ?? null,
            email: session.user.email ?? null,
            headline: null,
            location: null,
            languages: null,
            education: null,
            work_history: null,
            cities_lived: null,
            bio: null,
            goals: null,
            writing_style: null,
            signature: null,
            updated_at: new Date().toISOString(),
          },
        );
        setLoading(false);
      });
  }, [session]);

  function set(key: keyof Profile, value: string) {
    if (!profile) return;
    setProfile({ ...profile, [key]: value });
  }

  async function save() {
    if (!profile || !session) return;
    setSaving(true);
    setError(null);
    const { error: err } = await supabase.from("profiles").upsert({
      id: session.user.id,
      full_name: profile.full_name || null,
      email: profile.email || null,
      location: profile.location || null,
      languages: profile.languages || null,
      education: profile.education || null,
      work_history: profile.work_history || null,
      cities_lived: profile.cities_lived || null,
      bio: profile.bio || null,
      goals: profile.goals || null,
      writing_style: profile.writing_style || null,
      signature: profile.signature || null,
    });
    setSaving(false);
    if (err) setError(err.message);
    else setSavedAt(Date.now());
  }

  if (loading || !profile) return <Spinner label="Loading…" />;

  return (
    <div className="max-w-3xl">
      <PageHeader
        title="My Profile"
        subtitle="Everything here feeds the AI email drafter — the richer this is, the better your drafts sound."
      />

      <Card className="space-y-4 p-5">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Full name">
            <Input value={profile.full_name ?? ""} onChange={(e) => set("full_name", e.target.value)} />
          </Field>
          <Field label="Location">
            <Input value={profile.location ?? ""} onChange={(e) => set("location", e.target.value)} />
          </Field>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Languages spoken" hint='e.g. "English, French, Mandarin"'>
            <Input
              value={profile.languages ?? ""}
              onChange={(e) => set("languages", e.target.value)}
            />
          </Field>
          <Field label="Cities lived in" hint='e.g. "Vancouver, Toronto, London"'>
            <Input
              value={profile.cities_lived ?? ""}
              onChange={(e) => set("cities_lived", e.target.value)}
            />
          </Field>
        </div>

        <Field
          label="Schools"
          hint='Where you studied and what, e.g. "UBC — BCom Finance (2024–2028), Point Grey Secondary".'
        >
          <Textarea
            rows={2}
            value={profile.education ?? ""}
            onChange={(e) => set("education", e.target.value)}
          />
        </Field>

        <Field
          label="Jobs & work history"
          hint='Roles and companies, most recent first, e.g. "Summer Analyst @ RBC (2026), Barista @ JJ Bean (2023–2025)".'
        >
          <Textarea
            rows={3}
            value={profile.work_history ?? ""}
            onChange={(e) => set("work_history", e.target.value)}
          />
        </Field>

        <Field
          label="Background & other context"
          hint="Anything else a good email might reference: interests, clubs, awards, what you're known for. Update this as your life changes."
        >
          <Textarea rows={4} value={profile.bio ?? ""} onChange={(e) => set("bio", e.target.value)} />
        </Field>

        <Field
          label="Current goals"
          hint='What you are after right now, e.g. "Looking for 2027 summer analyst roles in Vancouver or Toronto".'
        >
          <Textarea rows={3} value={profile.goals ?? ""} onChange={(e) => set("goals", e.target.value)} />
        </Field>

        <Field
          label="Writing style"
          hint='How you sound, e.g. "casual but professional, short sentences, no exclamation marks".'
        >
          <Textarea
            rows={2}
            value={profile.writing_style ?? ""}
            onChange={(e) => set("writing_style", e.target.value)}
          />
        </Field>

        <Field label="Email signature" hint="Appended to AI drafts.">
          <Textarea
            rows={3}
            value={profile.signature ?? ""}
            onChange={(e) => set("signature", e.target.value)}
          />
        </Field>

        <div className="flex items-center gap-3">
          <Button onClick={() => void save()} busy={saving}>
            Save profile
          </Button>
          {savedAt && Date.now() - savedAt < 4000 && (
            <span className="text-sm font-medium text-emerald-600">Saved ✓</span>
          )}
          {error && <span className="text-sm text-red-600">{error}</span>}
        </div>
      </Card>
    </div>
  );
}
