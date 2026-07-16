import { useMemo, useState } from "react";
import { CalendarDays } from "lucide-react";
import { supabase } from "../lib/supabase";
import {
  markSynced,
  ReauthError,
  scanCalendarPeople,
  type CalendarPerson,
} from "../lib/google-sync";
import { guessEmailType, guessNameFromEmail, splitDisplayName } from "../lib/people";
import type { Bin, Contact } from "../lib/types";
import { useAuth } from "../hooks/useAuth";
import { relTime } from "../lib/time";
import { Badge, Button, Field, Modal, Select, Spinner } from "./ui";

const RANGES = [
  { label: "Past 3 months", months: 3 },
  { label: "Past 6 months", months: 6 },
  { label: "Past year", months: 12 },
  { label: "Past 2 years", months: 24 },
  { label: "Past 5 years", months: 60 },
  { label: "All time", months: null },
] as const;

type Phase = "setup" | "scanning" | "review" | "importing" | "done" | "reauth";

export default function CalendarScanModal({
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
  const [rangeIdx, setRangeIdx] = useState(2); // default: past year
  const [people, setPeople] = useState<CalendarPerson[]>([]);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [binId, setBinId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState(0);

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
    setError(null);
    try {
      const found = await scanCalendarPeople(token, session.user.email ?? "", range.months);
      await markSynced(session.user.id, { calendar: true });
      const candidates = [...found.values()]
        .filter((p) => !existingEmails.has(p.email))
        .sort((a, b) => b.meetings - a.meetings || b.lastMeeting.localeCompare(a.lastMeeting));
      setPeople(candidates);
      setChecked(new Set(candidates.map((p) => p.email))); // met in person → strong signal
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

  async function importChecked() {
    if (!session) return;
    setPhase("importing");
    setError(null);
    try {
      const rows = people
        .filter((p) => checked.has(p.email))
        .map((p) => {
          const name = p.name
            ? splitDisplayName(p.name)
            : (guessNameFromEmail(p.email) ?? { first: null, last: null });
          const type = guessEmailType(p.email);
          return {
            user_id: session.user.id,
            source: "calendar",
            bin_id: binId || null,
            first_name: name.first,
            last_name: name.last,
            email: p.email,
            email_work: type === "work" ? p.email : null,
            email_personal: type === "personal" ? p.email : null,
            last_meeting_at: p.lastMeeting,
          };
        });
      for (let i = 0; i < rows.length; i += 500) {
        const { error: err } = await supabase.from("contacts").insert(rows.slice(i, i + 500));
        if (err) throw new Error(err.message);
      }
      setAdded(rows.length);
      setPhase("done");
      onImported();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed");
      setPhase("review");
    }
  }

  return (
    <Modal title="Find contacts in your Calendar" onClose={onClose} wide>
      {phase === "reauth" ? (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Reading your calendar needs a fresh Google sign-in with calendar permission.
            Sign in again, then re-open this scan.
          </p>
          <Button onClick={() => void signInWithGoogle()}>Reconnect Google</Button>
        </div>
      ) : phase === "setup" ? (
        <div className="space-y-5">
          <p className="text-sm text-slate-600">
            Goes through your Google Calendar and finds everyone you've had meetings with —
            meeting rooms and automated invites are skipped. Nothing is saved until you
            confirm the list.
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
              <span>3 mo</span>
              <span>6 mo</span>
              <span>1 y</span>
              <span>2 y</span>
              <span>5 y</span>
              <span>All time</span>
            </div>
          </div>

          {error && <p className="text-sm text-red-600">{error}</p>}

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={() => void startScan()}>
              <CalendarDays className="h-4 w-4" /> Scan {range.label.toLowerCase()}
            </Button>
          </div>
        </div>
      ) : phase === "scanning" ? (
        <div className="py-6 text-center">
          <Spinner label={`Reading your calendar (${range.label.toLowerCase()})…`} />
        </div>
      ) : phase === "done" ? (
        <div className="space-y-4 text-center">
          <p className="text-sm text-slate-700">
            Added <span className="font-semibold text-emerald-600">{added}</span> contacts
            from your meetings.
          </p>
          <Button onClick={onClose}>Done</Button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm text-slate-600">
              {people.length === 0
                ? `No new people found in ${range.label.toLowerCase()}.`
                : `${people.length} people you've met with who aren't contacts yet.`}
            </p>
            <button
              className="shrink-0 text-xs font-medium text-blue-700 hover:underline"
              onClick={() => setPhase("setup")}
            >
              change period
            </button>
          </div>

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
                    const guess = !p.name ? guessNameFromEmail(p.email) : null;
                    const display =
                      p.name ?? (guess ? `${guess.first} ${guess.last}` : p.email);
                    return (
                      <li
                        key={p.email}
                        className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-blue-50/50"
                        onClick={() => toggle(p.email)}
                      >
                        <input type="checkbox" readOnly checked={checked.has(p.email)} />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-medium text-slate-700">
                            {display}
                            {guess && (
                              <span className="ml-1.5 text-xs font-normal text-slate-400">
                                (from address)
                              </span>
                            )}
                          </div>
                          <div className="truncate text-xs text-slate-400">{p.email}</div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <Badge>{guessEmailType(p.email)}</Badge>
                          <Badge color="blue">
                            {p.meetings} meeting{p.meetings === 1 ? "" : "s"}
                          </Badge>
                          <span className="w-16 text-right text-xs text-slate-400">
                            {relTime(p.lastMeeting)}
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
