import { useMemo, useState } from "react";
import { Inbox } from "lucide-react";
import { supabase } from "../lib/supabase";
import {
  applyActivity,
  fetchSignatures,
  markSynced,
  ReauthError,
  scanGmail,
  type GmailPerson,
  type ScanProgress,
} from "../lib/google-sync";
import { guessEmailType, guessNameFromEmail, splitDisplayName } from "../lib/people";
import { applySignature, signatureNote, type SignatureInfo } from "../lib/signature";
import type { Bin, Contact } from "../lib/types";
import { useAuth } from "../hooks/useAuth";
import { relTime } from "../lib/time";
import { Badge, Button, Field, Modal, Select, Spinner } from "./ui";

// Slider stops — caps scale up with the window so deep scans stay bounded.
const RANGES = [
  { label: "Past month", days: 31, cap: 400 },
  { label: "Past 3 months", days: 92, cap: 600 },
  { label: "Past 6 months", days: 183, cap: 800 },
  { label: "Past year", days: 366, cap: 1200 },
  { label: "Past 2 years", days: 731, cap: 1500 },
  { label: "Past 5 years", days: 1827, cap: 2000 },
  { label: "All time", days: null, cap: 2500 },
] as const;

type Phase = "setup" | "scanning" | "review" | "importing" | "done" | "reauth";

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
  const [phase, setPhase] = useState<Phase>("setup");
  const [rangeIdx, setRangeIdx] = useState(2); // default: past 6 months
  const [progress, setProgress] = useState<ScanProgress>({ done: 0, total: 0 });
  const [people, setPeople] = useState<GmailPerson[]>([]);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [binId, setBinId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    added: number;
    refreshed: number;
    enriched: number;
  } | null>(null);

  const existingEmails = useMemo(
    () => new Set(contacts.map((c) => c.email?.toLowerCase()).filter(Boolean) as string[]),
    [contacts],
  );

  const range = RANGES[rangeIdx];

  async function startScan() {
    const token = session?.provider_token;
    if (!token || !session) {
      setPhase("reauth");
      return;
    }
    setPhase("scanning");
    setProgress({ done: 0, total: 0 });
    setError(null);
    try {
      const after = range.days ? new Date(Date.now() - range.days * 86400000) : null;
      const agg = await scanGmail(
        token,
        session.user.email ?? "",
        { sentMax: range.cap, inboxMax: range.cap, after },
        setProgress,
      );

      // Quietly refresh "last emailed" on existing contacts — we have the data
      const { emailsUpdated } = await applyActivity(contacts, agg, null);
      await markSynced(session.user.id, { gmail: true });

      // Existing contacts missing phone/city: read their newest message and
      // harvest the signature (fills blanks only; source noted on the contact)
      let enriched = 0;
      try {
        const targets = contacts.flatMap((c) => {
          const em = c.email?.toLowerCase();
          const p = em ? agg.get(em) : undefined;
          return em && p?.lastReceivedId && (!c.phone || !c.city)
            ? [{ contact: c, email: em, messageId: p.lastReceivedId }]
            : [];
        });
        const sigs = await fetchSignatures(
          token,
          targets.map((t) => ({ email: t.email, messageId: t.messageId })),
          25,
        );
        for (const t of targets) {
          const info = sigs.get(t.email);
          if (!info) continue;
          const { patch, applied } = applySignature(t.contact, info);
          if (applied.length === 0) continue;
          const notes = [t.contact.notes, signatureNote(applied, t.email)]
            .filter(Boolean)
            .join("\n");
          await supabase
            .from("contacts")
            .update({ ...patch, notes })
            .eq("id", t.contact.id);
          enriched++;
        }
      } catch {
        // signature harvest is best-effort — never blocks the scan
      }

      const candidates = [...agg.values()]
        .filter((p) => !existingEmails.has(p.email))
        .sort((a, b) => b.sentTo - a.sentTo || b.lastDate.localeCompare(a.lastDate));
      setPeople(candidates);
      // Pre-check the strong signal: people YOU have written to
      setChecked(new Set(candidates.filter((p) => p.sentTo > 0).map((p) => p.email)));
      setResult({ added: 0, refreshed: emailsUpdated, enriched });
      setPhase("review");
    } catch (e) {
      if (e instanceof ReauthError) setPhase("reauth");
      else {
        setError(e instanceof Error ? e.message : "Scan failed");
        setPhase("setup");
      }
    }
  }

  function toggle(email: string) {
    const next = new Set(checked);
    if (next.has(email)) next.delete(email);
    else next.add(email);
    setChecked(next);
  }

  /** Display name from the mail header, else inferred from first.last@… */
  function nameFor(p: GmailPerson): { first: string | null; last: string | null; guessed: boolean } {
    if (p.name) return { ...splitDisplayName(p.name), guessed: false };
    const guess = guessNameFromEmail(p.email);
    if (guess) return { first: guess.first, last: guess.last, guessed: true };
    return { first: null, last: null, guessed: false };
  }

  async function importChecked() {
    if (!session) return;
    setPhase("importing");
    setError(null);
    try {
      const selected = people.filter((p) => checked.has(p.email));

      // Read the newest message from each person for signature data
      // (phone numbers, location) — best-effort, skipped if it fails.
      let sigs = new Map<string, SignatureInfo>();
      const token = session.provider_token;
      if (token) {
        try {
          sigs = await fetchSignatures(
            token,
            selected.flatMap((p) =>
              p.lastReceivedId ? [{ email: p.email, messageId: p.lastReceivedId }] : [],
            ),
            80,
          );
        } catch {
          // signatures are a bonus — import proceeds without them
        }
      }

      const rows = selected.map((p) => {
        const name = nameFor(p);
        const type = guessEmailType(p.email);
        const row: Record<string, string | null> = {
          user_id: session.user.id,
          source: "gmail",
          bin_id: binId || null,
          first_name: name.first,
          last_name: name.last,
          email: p.email,
          email_work: type === "work" ? p.email : null,
          email_personal: type === "personal" ? p.email : null,
          last_email_at: p.lastDate,
        };
        const info = sigs.get(p.email);
        if (info) {
          const { patch, applied } = applySignature({}, info);
          Object.assign(row, patch);
          if (applied.length > 0) row.notes = signatureNote(applied, p.email);
        }
        return row;
      });
      for (let i = 0; i < rows.length; i += 500) {
        const { error: err } = await supabase.from("contacts").insert(rows.slice(i, i + 500));
        if (err) throw new Error(err.message);
      }
      setResult((r) => ({
        added: rows.length,
        refreshed: r?.refreshed ?? 0,
        enriched: r?.enriched ?? 0,
      }));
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
      ) : phase === "setup" ? (
        <div className="space-y-5">
          <p className="text-sm text-slate-600">
            Scans your sent mail and inbox for real conversations — automated senders,
            relay services (craigslist replies, unsubscribe robots, FollowUpThen) and
            Gmail's promotions/social categories are skipped. Phone numbers and locations
            found in email signatures are filled in automatically, with the source noted
            on the contact. Nothing is saved until you confirm the list.
          </p>

          <div>
            <div className="mb-1 flex items-baseline justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                How far back?
              </span>
              <span className="text-sm font-semibold text-blue-700">{range.label}</span>
            </div>
            <input
              type="range"
              min={0}
              max={RANGES.length - 1}
              step={1}
              value={rangeIdx}
              onChange={(e) => setRangeIdx(Number(e.target.value))}
              className="w-full accent-blue-600"
            />
            <div className="mt-1 flex justify-between text-[10px] text-slate-400">
              <span>1 mo</span>
              <span>3 mo</span>
              <span>6 mo</span>
              <span>1 y</span>
              <span>2 y</span>
              <span>5 y</span>
              <span>All time</span>
            </div>
            <p className="mt-2 text-xs text-slate-400">
              Longer windows scan more mail (up to ~{range.cap.toLocaleString()} messages per
              mailbox) and take a little longer.
            </p>
          </div>

          {error && <p className="text-sm text-red-600">{error}</p>}

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={() => void startScan()}>
              <Inbox className="h-4 w-4" /> Scan {range.label.toLowerCase()}
            </Button>
          </div>
        </div>
      ) : phase === "scanning" ? (
        <div className="py-6 text-center">
          <Spinner
            label={
              progress.total > 0
                ? `Reading mail… ${progress.done}/${progress.total}`
                : "Listing mail…"
            }
          />
          <p className="text-xs text-slate-400">Scanning {range.label.toLowerCase()}.</p>
        </div>
      ) : phase === "done" ? (
        <div className="space-y-4 text-center">
          <p className="text-sm text-slate-700">
            Added <span className="font-semibold text-emerald-600">{result?.added ?? 0}</span>{" "}
            new contacts
            {(result?.refreshed ?? 0) > 0 && (
              <> · refreshed “last emailed” on {result?.refreshed} existing contacts</>
            )}
            {(result?.enriched ?? 0) > 0 && (
              <> · pulled signature phone/location onto {result?.enriched} existing contacts</>
            )}
            .
          </p>
          <p className="text-xs text-slate-400">
            Contact details found in email signatures carry a note naming the source.
          </p>
          <Button onClick={onClose}>Done</Button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm text-slate-600">
              {people.length === 0 ? (
                <>No new people found in {range.label.toLowerCase()}.</>
              ) : (
                <>
                  {people.length} people found ({range.label.toLowerCase()}).{" "}
                  <span className="text-slate-400">People you've written to are pre-selected.</span>
                </>
              )}
            </p>
            <button
              className="shrink-0 text-xs font-medium text-blue-700 hover:underline"
              onClick={() => setPhase("setup")}
            >
              change period
            </button>
          </div>

          {((result?.refreshed ?? 0) > 0 || (result?.enriched ?? 0) > 0) && (
            <p className="text-xs text-emerald-600">
              {(result?.refreshed ?? 0) > 0 && (
                <>Already refreshed “last emailed” on {result?.refreshed} existing contacts. </>
              )}
              {(result?.enriched ?? 0) > 0 && (
                <>
                  Pulled phone/location from email signatures onto {result?.enriched} existing
                  contact{result?.enriched === 1 ? "" : "s"}.
                </>
              )}
            </p>
          )}

          {people.length > 0 && (
            <>
              <div className="flex justify-end gap-2 text-xs">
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

              <div className="max-h-72 overflow-y-auto rounded-md border border-slate-200">
                <ul className="divide-y divide-slate-100">
                  {people.map((p) => {
                    const name = nameFor(p);
                    const display = [name.first, name.last].filter(Boolean).join(" ");
                    return (
                      <li
                        key={p.email}
                        className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-blue-50/50"
                        onClick={() => toggle(p.email)}
                      >
                        <input type="checkbox" readOnly checked={checked.has(p.email)} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium text-slate-700">
                            {display || p.email}
                            {name.guessed && (
                              <span className="ml-1.5 text-xs font-normal text-slate-400">
                                (from address)
                              </span>
                            )}
                          </div>
                          <div className="truncate text-xs text-slate-400">{p.email}</div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <Badge>{guessEmailType(p.email)}</Badge>
                          {p.sentTo > 0 && <Badge color="blue">{p.sentTo} sent</Badge>}
                          {p.receivedFrom > 0 && <Badge>{p.receivedFrom} received</Badge>}
                          <span className="w-16 text-right text-xs text-slate-400">
                            {relTime(p.lastDate)}
                          </span>
                        </div>
                      </li>
                    );
                  })}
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
