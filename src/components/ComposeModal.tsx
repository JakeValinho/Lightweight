import { useState } from "react";
import { Sparkles } from "lucide-react";
import type { Contact } from "../lib/types";
import { contactName } from "../lib/types";
import { callFunction } from "../lib/supabase";
import { Button, Field, Input, Modal, Textarea } from "./ui";

export default function ComposeModal({
  contact,
  onClose,
  onSent,
}: {
  contact: Contact;
  onClose: () => void;
  onSent?: () => void;
}) {
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [intent, setIntent] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentOk, setSentOk] = useState(false);

  async function draftWithAi() {
    if (!intent.trim()) {
      setError("Tell the AI what you want out of this email first.");
      return;
    }
    setDrafting(true);
    setError(null);
    try {
      const draft = await callFunction<{ subject: string; body: string }>("draft-email", {
        contact_id: contact.id,
        intent: intent.trim(),
      });
      setSubject(draft.subject);
      setBody(draft.body);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Drafting failed");
    } finally {
      setDrafting(false);
    }
  }

  async function send() {
    if (!contact.email) {
      setError("This contact has no email address.");
      return;
    }
    if (!subject.trim() || !body.trim()) {
      setError("Subject and body are required.");
      return;
    }
    setSending(true);
    setError(null);
    try {
      await callFunction("gmail-send", {
        to: contact.email,
        subject: subject.trim(),
        body,
        contact_id: contact.id,
      });
      setSentOk(true);
      onSent?.();
      setTimeout(onClose, 900);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Send failed");
    } finally {
      setSending(false);
    }
  }

  return (
    <Modal title={`Email ${contactName(contact)}`} onClose={onClose} wide>
      <div className="space-y-4">
        <div className="rounded-md border border-blue-200 bg-blue-50 p-3">
          <div className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-blue-900">
            <Sparkles className="h-4 w-4" /> AI draft
          </div>
          <div className="flex gap-2">
            <Input
              placeholder='What do you want? e.g. "ask for a 15-min coffee chat about their team"'
              value={intent}
              onChange={(e) => setIntent(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void draftWithAi()}
            />
            <Button variant="secondary" onClick={() => void draftWithAi()} busy={drafting}>
              Draft
            </Button>
          </div>
          <p className="mt-1.5 text-xs text-blue-800/70">
            Uses your profile (My Profile page) plus this contact's details and history.
          </p>
        </div>

        <Field label="To">
          <Input value={contact.email ?? ""} disabled />
          {contact.email_inferred && (
            <p className="mt-1 text-xs font-medium text-amber-700">
              ⚠ This address was inferred from their name + company — it may not exist. Verify
              it on the contact page if the send matters.
            </p>
          )}
        </Field>
        <Field label="Subject">
          <Input value={subject} onChange={(e) => setSubject(e.target.value)} />
        </Field>
        <Field label="Body">
          <Textarea rows={10} value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>

        {error && <p className="text-sm text-red-600">{error}</p>}
        {sentOk && <p className="text-sm font-medium text-emerald-600">Sent ✓</p>}

        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void send()} busy={sending} disabled={!contact.email}>
            Send via Gmail
          </Button>
        </div>
      </div>
    </Modal>
  );
}
