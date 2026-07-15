import { useEffect, useMemo, useState } from "react";
import { Inbox } from "lucide-react";
import { supabase } from "../lib/supabase";
import {
  applyActivity,
  markSynced,
  ReauthError,
  scanGmail,
  type GmailPerson,
  type ScanProgress,
} from "../lib/google-sync";
import type { Bin, Contact } from "../lib/types";
import { useAuth } from "../hooks/useAuth";
import { relTime } from "../lib/time";
import { Badge, Button, Field, Modal, Select, Spinner } from "./ui";

export default function GmailScanModal({
  contacts,
  bins,
  onClose,
  onImported,
}: {
  contacts: Contact[];
  bins: Bin[];
  onClose: () => void;
  onImported: () => void;
}) {
  const { session, signInWithGoogle } = useAuth();
  const [phase, setPhase] = useState<"scanning" | "review" | "importing" | "done" | "reauth">(
    "scanning",
  );
  const [progress, setProgress] = useState<ScanProgress>({ done: 0, total: 0 });
  const [people, setPeople] = useState<GmailPerson[]>([]);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [binId, setBinId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ added: number; refreshed: number } | null>(null);

  const existingEmails = useMemo(
    () => new Set(contacts.map((c) => c.email?.toLowerCase()).filter(Boolean) as string[]),
    [contacts],
  );

  useEffect(() => {
    const token = session?.provider_token;
    if (!token || !session) {
      setPhase("reauth");
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const agg = await scanGmail(token, session.user.email ?? "", {}, (p) => {
          if (!cancelled) setProgress(p);
        });
        if (cancelled) return;

        // Quietly refresh "last emailed" on existing contacts — we have the data
        const { emailsUpdated } = await applyActivity(contacts, agg, null);
        await markSynced(session.user.id, { gmail: true });

        const candidates = [...agg.values()]
          .filter((p) => !existingEmails.has(p.email))
          .sort((a, b) => b.sentTo - a.sentTo || b.lastDate.localeCompare(a.lastDate));
        setPeople(candidates);
        // Pre-check the strong signal: people YOU have written to
        setChecked(new Set(candidates.filter((p) => p.sentTo > 0).map((p) => p.email)));
        setResult({ added: 0, refreshed: emailsUpdated });
        setPhase("review");
      } catch (e) {
        if (cancelled) return;
        if (e instanceof ReauthError) setPhase("reauth");
        else {
          setError(e instanceof Error ? e.message : "Scan failed");
          setPhase("review");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggle(email: string) {
    const next = new Set(checked);
    if (next.has(email)) next.delete(email);
    else next.add(email);
    setChecked(next);
  }

  async function importChecked() {
    if (!session) return;
    setPhase("importing");
    setError(null);
    try {
      const rows = people
        .filter((p) => checked.has(p.email))
        .map((p) => {
          const parts = (p.name ?? "").trim().split(/\s+/).filter(Boolean);
          const first = parts.length > 0 ? parts.slice(0, -1).join(" ") || parts[0] : null;
          const last = parts.length > 1 ? parts[parts.length - 1] : null;
          return {
            user_id: session.user.id,
            source: "gmail",
            bin_id: binId || null,
            first_name: first,
            last_name: last,
            email: p.email,
            last_email_at: p.lastDate,
          };
        });
      for (let i = 0; i < rows.length; i += 500) {
        const { error: err } = await supabase.from("contacts").insert(rows.slice(i, i + 500));
        if (err) throw new Error(err.message);
      }
      setResult((r) => ({ added: rows.length, refreshed: r?.refreshed ?? 0 }));
      setPhase("done");
      onImported();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed");
      setPhase("review");
    }
  }

  return (
    <Modal title="Find contacts in Gmail" onClose={onClose} wide>
      {phase === "reauth" ? (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Reading Gmail needs a fresh Google sign-in (this app recently added read
            permissions). Sign in with Google, approve the new permissions, then re-open
            this scan.
          </p>
          <Button onClick={() => void signInWithGoogle()}>Reconnect Google</Button>
        </div>
      ) : phase === "scanning" ? (
        <div className="py-6 text-center">
          <Spinner
            label={
              progress.total > 0
                ? `Reading recent mail… ${progress.done}/${progress.total}`
                : "Listing recent mail…"
            }
          />
          <p className="text-xs text-slate-400">
            Scans your recent sent mail and inbox (promotions, social and automated
            senders are skipped). Nothing is stored until you confirm.
          </p>
        </div>
      ) : phase === "done" ? (
        <div className="space-y-4 text-center">
          <p className="text-sm text-slate-700">
            Added <span className="font-semibold text-emerald-600">{result?.added ?? 0}</span>{" "}
            new contacts
            {(result?.refreshed ?? 0) > 0 && (
              <> · refreshed “last emailed” on {result?.refreshed} existing contacts</>
            )}
            .
          </p>
          <Button onClick={onClose}>Done</Button>
        </div>
      ) : (
        <div className="space-y-3">
          {(result?.refreshed ?? 0) > 0 && (
            <p className="text-xs text-emerald-600">
              Already refreshed “last emailed” on {result?.refreshed} existing contacts.
            </p>
          )}
          {people.length === 0 ? (
            <div className="py-8 text-center">
              <Inbox className="mx-auto mb-2 h-7 w-7 text-slate-300" />
              <p className="text-sm text-slate-500">
                No new people found — everyone in your recent real conversations is already a
                contact.
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <p className="text-sm text-slate-600">
                  {people.length} people found in your recent conversations.{" "}
                  <span className="text-slate-400">
                    People you've written to are pre-selected.
                  </span>
                </p>
                <div className="flex gap-2 text-xs">
                  <button
                    className="font-medium text-blue-700 hover:underline"
                    onClick={() => setChecked(new Set(people.map((p) => p.email)))}
                  >
                    Select all
                  </button>
                  <button
                    className="font-medium text-slate-500 hover:underline"
                    onClick={() => setChecked(new Set())}
                  >
                    None
                  </button>
                </div>
              </div>

              <div className="max-h-72 overflow-y-auto rounded-md border border-slate-200">
                <ul className="divide-y divide-slate-100">
                  {people.map((p) => (
                    <li
                      key={p.email}
                      className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-blue-50/50"
                      onClick={() => toggle(p.email)}
                    >
                      <input type="checkbox" readOnly checked={checked.has(p.email)} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium text-slate-700">
                          {p.name ?? p.email}
                        </div>
                        <div className="truncate text-xs text-slate-400">{p.email}</div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {p.sentTo > 0 && (
                          <Badge color="blue">
                            {p.sentTo} sent
                          </Badge>
                        )}
                        {p.receivedFrom > 0 && <Badge>{p.receivedFrom} received</Badge>}
                        <span className="w-16 text-right text-xs text-slate-400">
                          {relTime(p.lastDate)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>

              <Field label="Put new contacts in a bin (optional)">
                <Select value={binId} onChange={(e) => setBinId(e.target.value)}>
                  <option value="">No bin</option>
                  {bins.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          )}

          {error && <p className="text-sm text-red-600">{error}</p>}

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            {people.length > 0 && (
              <Button
                onClick={() => void importChecked()}
                busy={phase === "importing"}
                disabled={checked.size === 0}
              >
                Add {checked.size} contact{checked.size === 1 ? "" : "s"}
              </Button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
