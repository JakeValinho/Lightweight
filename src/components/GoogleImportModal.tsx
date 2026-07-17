import { useState } from "react";
import { fetchAll } from "../lib/fetchAll";
import { supabase } from "../lib/supabase";
import { useAuth } from "../hooks/useAuth";
import { guessEmailType, guessNameFromEmail } from "../lib/people";
import type { Bin } from "../lib/types";
import { Button, Field, Modal, Select } from "./ui";

interface Person {
  names?: { givenName?: string; familyName?: string }[];
  emailAddresses?: { value?: string; type?: string }[];
  organizations?: { name?: string; title?: string }[];
  addresses?: { city?: string; country?: string }[];
  phoneNumbers?: { value?: string; type?: string }[];
  urls?: { value?: string }[];
}

/** Google's label if present ("work"/"home"), else guess by domain. */
function classifyEmail(value: string, googleType?: string): "work" | "personal" {
  const t = (googleType ?? "").toLowerCase();
  if (t === "work") return "work";
  if (t === "home") return "personal";
  return guessEmailType(value);
}

function classifyPhone(googleType?: string): "work" | "personal" {
  const t = (googleType ?? "").toLowerCase();
  return t === "work" ? "work" : "personal";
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

      const existing = await fetchAll<{ email: string | null }>("contacts", "email");
      const existingEmails = new Set(
        existing.map((c) => c.email?.toLowerCase()).filter(Boolean),
      );

      const seen = new Set<string>();
      const toInsert: Record<string, unknown>[] = [];
      let skipped = 0;

      for (const p of people) {
        const email = p.emailAddresses?.[0]?.value?.toLowerCase();
        let firstName = p.names?.[0]?.givenName ?? null;
        let lastName = p.names?.[0]?.familyName ?? null;
        if (!firstName && !lastName && email) {
          // no saved name — try inferring from first.last@…
          const guess = guessNameFromEmail(email);
          if (guess) {
            firstName = guess.first;
            lastName = guess.last;
          }
        }
        if (!email && !firstName && !lastName) continue;
        if (email && (existingEmails.has(email) || seen.has(email))) {
          skipped++;
          continue;
        }
        if (email) seen.add(email);

        // Sort every email/phone into work vs personal buckets
        let emailWork: string | null = null;
        let emailPersonal: string | null = null;
        for (const e of p.emailAddresses ?? []) {
          const v = e.value?.toLowerCase();
          if (!v) continue;
          const kind = classifyEmail(v, e.type);
          if (kind === "work" && !emailWork) emailWork = v;
          if (kind === "personal" && !emailPersonal) emailPersonal = v;
        }
        let phoneWork: string | null = null;
        let phonePersonal: string | null = null;
        for (const ph of p.phoneNumbers ?? []) {
          if (!ph.value) continue;
          const kind = classifyPhone(ph.type);
          if (kind === "work" && !phoneWork) phoneWork = ph.value;
          if (kind === "personal" && !phonePersonal) phonePersonal = ph.value;
        }

        toInsert.push({
          user_id: userId,
          source: "google",
          bin_id: binId || null,
          first_name: firstName,
          last_name: lastName,
          email: email ?? null,
          email_work: emailWork,
          email_personal: emailPersonal,
          phone: p.phoneNumbers?.[0]?.value ?? null,
          phone_work: phoneWork,
          phone_personal: phonePersonal,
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
