import { useMemo, useState } from "react";
import { Wand2 } from "lucide-react";
import { supabase } from "../lib/supabase";
import { inferEmails, type EmailProposal } from "../lib/inferEmail";
import { guessEmailType } from "../lib/people";
import { contactName, type Contact } from "../lib/types";
import { Badge, Button, Input, Modal } from "./ui";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function InferEmailsModal({
  contacts,
  onClose,
  onApplied,
}: {
  contacts: Contact[];
  onClose: () => void;
  onApplied: () => void;
}) {
  const result = useMemo(() => inferEmails(contacts), [contacts]);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState<Set<string>>(
    () => new Set(result.proposals.filter((p) => !p.conflict).map((p) => p.contact.id)),
  );
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ applied: number; failed: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  function toggle(id: string) {
    const next = new Set(checked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setChecked(next);
  }

  function finalEmail(p: EmailProposal): string {
    return (edits[p.contact.id] ?? p.email).trim().toLowerCase();
  }

  async function apply() {
    setBusy(true);
    setError(null);
    let applied = 0;
    let failed = 0;
    for (const p of result.proposals) {
      if (!checked.has(p.contact.id)) continue;
      const email = finalEmail(p);
      if (!EMAIL_RE.test(email)) {
        failed++;
        continue;
      }
      const note = `[${new Date().toLocaleDateString()}] Email inferred (${email}) — ${p.methodText}. Unverified.`;
      const patch: Record<string, unknown> = {
        email,
        email_inferred: true,
        notes: p.contact.notes ? `${p.contact.notes}\n\n${note}` : note,
      };
      const kind = guessEmailType(email);
      if (kind === "work" && !p.contact.email_work) patch.email_work = email;
      if (kind === "personal" && !p.contact.email_personal) patch.email_personal = email;
      const { error: err } = await supabase.from("contacts").update(patch).eq("id", p.contact.id);
      if (err) failed++;
      else applied++;
    }
    setBusy(false);
    setDone({ applied, failed });
    onApplied();
  }

  const skippedLine = (list: Contact[], reason: string) =>
    list.length > 0 && (
      <p className="text-xs text-amber-700">
        {list.length} skipped — {reason}:{" "}
        <span className="text-amber-600">
          {list.slice(0, 8).map(contactName).join(", ")}
          {list.length > 8 && ` +${list.length - 8} more`}
        </span>
      </p>
    );

  return (
    <Modal title="Infer emails" onClose={onClose} wide>
      {done ? (
        <div className="space-y-4 text-center">
          <p className="text-sm text-slate-700">
            Set <span className="font-semibold text-emerald-600">{done.applied}</span> inferred
            email{done.applied === 1 ? "" : "s"}
            {done.failed > 0 && <> · {done.failed} failed</>}. Each contact got a note, and the
            address stays marked <Badge color="amber">inferred</Badge> until verified.
          </p>
          <Button onClick={onClose}>Done</Button>
        </div>
      ) : result.proposals.length === 0 ? (
        <div className="space-y-3">
          <p className="text-sm text-slate-500">
            Nobody to infer for — every contact either has an email already or is missing the
            name/company needed to guess one.
          </p>
          {skippedLine(result.noCompany, "no company, so no domain to build from")}
          {skippedLine(result.noName, "missing a first or last name")}
          <div className="flex justify-end">
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-slate-600">
            {result.proposals.length} proposal{result.proposals.length === 1 ? "" : "s"}. Where
            you already have someone at the same company, their real email's format is copied;
            otherwise it's a name + company guess. Edit anything before applying — everything
            here is saved as <Badge color="amber">inferred</Badge> with an explanatory note.
          </p>

          <div className="max-h-80 overflow-y-auto rounded-md border border-slate-200">
            <ul className="divide-y divide-slate-100">
              {result.proposals.map((p) => (
                <li key={p.contact.id} className="flex items-center gap-3 px-3 py-2">
                  <input
                    type="checkbox"
                    disabled={!!p.conflict}
                    checked={checked.has(p.contact.id)}
                    onChange={() => toggle(p.contact.id)}
                  />
                  <div className="w-44 min-w-0 shrink-0">
                    <div className="truncate text-sm font-medium text-slate-700">
                      {contactName(p.contact)}
                    </div>
                    <div className="truncate text-xs text-slate-400">{p.contact.company}</div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <Input
                      value={edits[p.contact.id] ?? p.email}
                      disabled={!!p.conflict}
                      onChange={(e) =>
                        setEdits({ ...edits, [p.contact.id]: e.target.value })
                      }
                    />
                    {p.conflict && (
                      <div className="mt-0.5 text-xs text-amber-700">{p.conflict}</div>
                    )}
                  </div>
                  <Badge color={p.method === "guessed" ? "slate" : "blue"}>
                    {p.method === "teammate-pattern"
                      ? "teammate format"
                      : p.method === "teammate-domain"
                        ? "teammate domain"
                        : "guessed"}
                  </Badge>
                </li>
              ))}
            </ul>
          </div>

          {skippedLine(result.noCompany, "no company, so no domain to build from")}
          {skippedLine(result.noName, "missing a first or last name")}
          {error && <p className="text-sm text-red-600">{error}</p>}

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={() => void apply()} busy={busy} disabled={checked.size === 0}>
              <Wand2 className="h-4 w-4" /> Apply {checked.size} inferred email
              {checked.size === 1 ? "" : "s"}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
