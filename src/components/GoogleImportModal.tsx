import { useState } from "react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../hooks/useAuth";
import type { Bin } from "../lib/types";
import { Button, Field, Modal, Select } from "./ui";

interface Person {
  names?: { givenName?: string; familyName?: string }[];
  emailAddresses?: { value?: string }[];
  organizations?: { name?: string; title?: string }[];
  addresses?: { city?: string; country?: string }[];
  phoneNumbers?: { value?: string }[];
  urls?: { value?: string }[];
}

export default function GoogleImportModal({
  bins,
  onClose,
  onImported,
}: {
  bins: Bin[];
  onClose: () => void;
  onImported: () => void;
}) {
  const { session, signInWithGoogle } = useAuth();
  const [binId, setBinId] = useState("");
  const [busy, setBusy] = useState(false);
  const [needsReauth, setNeedsReauth] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ imported: number; skipped: number } | null>(null);

  async function runImport() {
    const token = session?.provider_token;
    const userId = session?.user.id;
    if (!userId) return;
    if (!token) {
      setNeedsReauth(true);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // Page through the People API with the Google token from login
      const people: Person[] = [];
      let pageToken: string | undefined;
      do {
        const params = new URLSearchParams({
          personFields: "names,emailAddresses,organizations,addresses,phoneNumbers,urls",
          pageSize: "1000",
        });
        if (pageToken) params.set("pageToken", pageToken);
        const res = await fetch(
          `https://people.googleapis.com/v1/people/me/connections?${params}`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (res.status === 401 || res.status === 403) {
          setNeedsReauth(true);
          return;
        }
        if (!res.ok) throw new Error(`People API error (${res.status})`);
        const data = await res.json();
        people.push(...(data.connections ?? []));
        pageToken = data.nextPageToken;
      } while (pageToken);

      const { data: existing } = await supabase.from("contacts").select("email");
      const existingEmails = new Set(
        (existing ?? []).map((c) => c.email?.toLowerCase()).filter(Boolean),
      );

      const seen = new Set<string>();
      const toInsert: Record<string, unknown>[] = [];
      let skipped = 0;

      for (const p of people) {
        const email = p.emailAddresses?.[0]?.value?.toLowerCase();
        const firstName = p.names?.[0]?.givenName ?? null;
        const lastName = p.names?.[0]?.familyName ?? null;
        if (!email && !firstName && !lastName) continue;
        if (email && (existingEmails.has(email) || seen.has(email))) {
          skipped++;
          continue;
        }
        if (email) seen.add(email);
        toInsert.push({
          user_id: userId,
          source: "google",
          bin_id: binId || null,
          first_name: firstName,
          last_name: lastName,
          email: email ?? null,
          phone: p.phoneNumbers?.[0]?.value ?? null,
          company: p.organizations?.[0]?.name ?? null,
          title: p.organizations?.[0]?.title ?? null,
          city: p.addresses?.[0]?.city ?? null,
          country: p.addresses?.[0]?.country ?? null,
          website: p.urls?.[0]?.value ?? null,
        });
      }

      for (let i = 0; i < toInsert.length; i += 500) {
        const { error: insErr } = await supabase
          .from("contacts")
          .insert(toInsert.slice(i, i + 500));
        if (insErr) throw new Error(insErr.message);
      }

      setResult({ imported: toInsert.length, skipped });
      onImported();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Import Google Contacts" onClose={onClose}>
      {result ? (
        <div className="space-y-4 text-center">
          <p className="text-sm text-slate-700">
            Imported <span className="font-semibold text-emerald-600">{result.imported}</span>{" "}
            contacts{result.skipped > 0 && <> · skipped {result.skipped} duplicates</>}.
          </p>
          <Button onClick={onClose}>Done</Button>
        </div>
      ) : needsReauth ? (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Your Google session has expired. Sign in with Google again to refresh access,
            then re-open this import.
          </p>
          <Button onClick={() => void signInWithGoogle()}>Reconnect Google</Button>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Pulls everyone from your Google Contacts (name, email, company, title, city,
            phone). Existing emails are skipped, so it's safe to run again later.
          </p>
          <Field label="Put everyone in a bin (optional)">
            <Select value={binId} onChange={(e) => setBinId(e.target.value)}>
              <option value="">No bin</option>
              {bins.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={() => void runImport()} busy={busy}>
              Import from Google
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
