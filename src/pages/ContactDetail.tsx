import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Mail, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { invalidateStore } from "../lib/store";
import { supabase } from "../lib/supabase";
import {
  contactName,
  lastInteraction,
  type Bin,
  type Contact,
  type EmailLog,
  type FieldDef,
  type Group,
} from "../lib/types";
import { relTime } from "../lib/time";
import {
  fetchEmailHistory,
  ReauthError,
  type GmailHistoryItem,
} from "../lib/google-sync";
import { useAuth } from "../hooks/useAuth";
import { Badge, Button, Card, Field, Input, PageHeader, Select, Spinner, Textarea } from "../components/ui";
import ComposeModal from "../components/ComposeModal";

const STANDARD_FIELDS: { key: keyof Contact; label: string; type?: string }[] = [
  { key: "first_name", label: "First name" },
  { key: "last_name", label: "Last name" },
  { key: "email", label: "Primary email", type: "email" },
  { key: "phone", label: "Primary phone" },
  { key: "email_work", label: "Work email", type: "email" },
  { key: "email_personal", label: "Personal email", type: "email" },
  { key: "phone_work", label: "Work phone" },
  { key: "phone_personal", label: "Personal phone" },
  { key: "company", label: "Company" },
  { key: "title", label: "Title" },
  { key: "city", label: "City" },
  { key: "country", label: "Country" },
  { key: "linkedin_url", label: "LinkedIn URL" },
  { key: "website", label: "Website" },
];

export default function ContactDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { session } = useAuth();

  const [contact, setContact] = useState<Contact | null>(null);
  const [bins, setBins] = useState<Bin[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [memberGroupIds, setMemberGroupIds] = useState<Set<string>>(new Set());
  const [fieldDefs, setFieldDefs] = useState<FieldDef[]>([]);
  const [history, setHistory] = useState<EmailLog[]>([]);
  const [gmailHistory, setGmailHistory] = useState<GmailHistoryItem[] | null>(null);
  const [historyNote, setHistoryNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showCompose, setShowCompose] = useState(false);
  const [newFieldLabel, setNewFieldLabel] = useState("");
  const originalEmail = useRef<string | null>(null);

  async function load() {
    if (!id) return;
    const [c, b, g, m, f, h] = await Promise.all([
      supabase.from("contacts").select("*").eq("id", id).maybeSingle(),
      supabase.from("bins").select("*").order("created_at"),
      supabase.from("groups").select("*").order("created_at"),
      supabase.from("contact_groups").select("group_id").eq("contact_id", id),
      supabase.from("field_defs").select("*").order("created_at"),
      supabase.from("email_log").select("*").eq("contact_id", id).order("sent_at", { ascending: false }).limit(20),
    ]);
    setContact((c.data as Contact) ?? null);
    originalEmail.current = (c.data as Contact | null)?.email ?? null;
    setBins((b.data as Bin[]) ?? []);
    setGroups((g.data as Group[]) ?? []);
    setMemberGroupIds(new Set((m.data ?? []).map((r) => r.group_id as string)));
    setFieldDefs((f.data as FieldDef[]) ?? []);
    setHistory((h.data as EmailLog[]) ?? []);
    setLoading(false);
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Live email history straight from Gmail (both directions)
  useEffect(() => {
    const email = contact?.email;
    const token = session?.provider_token;
    if (!email) return;
    if (!token) {
      setHistoryNote("Sign in with Google again to see live Gmail history.");
      return;
    }
    let cancelled = false;
    fetchEmailHistory(token, email)
      .then((items) => {
        if (!cancelled) setGmailHistory(items);
      })
      .catch((e) => {
        if (cancelled) return;
        setHistoryNote(
          e instanceof ReauthError
            ? "Sign in with Google again to see live Gmail history."
            : "Couldn't load Gmail history right now.",
        );
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contact?.email, session?.provider_token]);

  const binGroups = useMemo(
    () => groups.filter((g) => g.bin_id === contact?.bin_id),
    [groups, contact?.bin_id],
  );

  function setField(key: string, value: string) {
    if (!contact) return;
    setContact({ ...contact, [key]: value } as Contact);
  }

  function setCustom(key: string, value: string) {
    if (!contact) return;
    setContact({ ...contact, custom: { ...contact.custom, [key]: value } });
  }

  async function save() {
    if (!contact) return;
    setSaving(true);
    setError(null);
    const newEmail = contact.email?.trim().toLowerCase() || null;
    // typing a different email (or clearing it) counts as human verification
    const emailInferred =
      newEmail && newEmail === originalEmail.current ? contact.email_inferred : false;
    const { error: err } = await supabase
      .from("contacts")
      .update({
        first_name: contact.first_name || null,
        last_name: contact.last_name || null,
        email: newEmail,
        email_inferred: emailInferred,
        phone: contact.phone || null,
        email_work: contact.email_work?.trim().toLowerCase() || null,
        email_personal: contact.email_personal?.trim().toLowerCase() || null,
        phone_work: contact.phone_work || null,
        phone_personal: contact.phone_personal || null,
        company: contact.company || null,
        title: contact.title || null,
        city: contact.city || null,
        country: contact.country || null,
        linkedin_url: contact.linkedin_url || null,
        website: contact.website || null,
        notes: contact.notes || null,
        bin_id: contact.bin_id || null,
        custom: contact.custom ?? {},
      })
      .eq("id", contact.id);
    setSaving(false);
    if (err) setError(err.message);
    else {
      setSavedAt(Date.now());
      originalEmail.current = newEmail;
      setContact({ ...contact, email: newEmail, email_inferred: emailInferred });
      void invalidateStore();
    }
  }

  async function markEmailVerified() {
    if (!contact) return;
    await supabase.from("contacts").update({ email_inferred: false }).eq("id", contact.id);
    setContact({ ...contact, email_inferred: false });
    void invalidateStore();
  }

  async function toggleGroup(groupId: string) {
    if (!contact || !session) return;
    const next = new Set(memberGroupIds);
    if (next.has(groupId)) {
      next.delete(groupId);
      await supabase
        .from("contact_groups")
        .delete()
        .eq("contact_id", contact.id)
        .eq("group_id", groupId);
    } else {
      next.add(groupId);
      await supabase.from("contact_groups").insert({
        contact_id: contact.id,
        group_id: groupId,
        user_id: session.user.id,
      });
    }
    setMemberGroupIds(next);
    void invalidateStore();
  }

  async function addCustomField() {
    const label = newFieldLabel.trim();
    if (!label || !session) return;
    await supabase
      .from("field_defs")
      .upsert({ user_id: session.user.id, key: label, label }, { onConflict: "user_id,key" });
    setNewFieldLabel("");
    const { data } = await supabase.from("field_defs").select("*").order("created_at");
    setFieldDefs((data as FieldDef[]) ?? []);
  }

  async function remove() {
    if (!contact) return;
    if (!confirm(`Delete ${contactName(contact)}? This can't be undone.`)) return;
    await supabase.from("contacts").delete().eq("id", contact.id);
    void invalidateStore();
    navigate("/contacts");
  }

  if (loading) return <Spinner label="Loading…" />;
  if (!contact) {
    return (
      <div>
        <p className="text-sm text-slate-500">Contact not found.</p>
        <Link to="/contacts" className="text-sm text-blue-700 hover:underline">
          ← Back to contacts
        </Link>
      </div>
    );
  }

  return (
    <div>
      <Link
        to="/contacts"
        className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700"
      >
        <ArrowLeft className="h-4 w-4" /> Contacts
      </Link>

      <PageHeader
        title={contactName(contact)}
        subtitle={[contact.title, contact.company].filter(Boolean).join(" · ") || undefined}
        actions={
          <>
            <Button variant="secondary" onClick={() => setShowCompose(true)} disabled={!contact.email}>
              <Mail className="h-4 w-4" /> Email
            </Button>
            <Button variant="danger" onClick={() => void remove()}>
              <Trash2 className="h-4 w-4" />
            </Button>
          </>
        }
      />

      {(contact.sources?.length ?? 0) > 0 && (
        <div className="-mt-2 mb-3 flex items-center gap-1.5 text-xs text-slate-400">
          <span>Info from:</span>
          {contact.sources.map((s) => (
            <Badge key={s}>{s}</Badge>
          ))}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Left column: details */}
        <div className="space-y-4 lg:col-span-2">
          <Card className="p-4">
            <h2 className="mb-3 text-sm font-semibold text-slate-700">Details</h2>
            {contact.email_inferred && contact.email && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2">
                <span className="text-sm text-amber-800">
                  <span className="font-semibold">Inferred email</span> — {contact.email} was
                  generated from their name + company and may not be real.
                </span>
                <Button variant="secondary" onClick={() => void markEmailVerified()}>
                  <ShieldCheck className="h-4 w-4" /> Mark verified
                </Button>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              {STANDARD_FIELDS.map((f) => (
                <Field key={f.key} label={f.label}>
                  <Input
                    type={f.type ?? "text"}
                    value={(contact[f.key] as string | null) ?? ""}
                    onChange={(e) => setField(f.key as string, e.target.value)}
                  />
                </Field>
              ))}
            </div>
          </Card>

          <Card className="p-4">
            <h2 className="mb-3 text-sm font-semibold text-slate-700">Custom categories</h2>
            {fieldDefs.length === 0 && (
              <p className="mb-3 text-sm text-slate-400">
                No custom categories yet — add one below (e.g. "School", "How we met").
              </p>
            )}
            <div className="grid grid-cols-2 gap-3">
              {fieldDefs.map((f) => (
                <Field key={f.id} label={f.label}>
                  <Input
                    value={contact.custom?.[f.key] ?? ""}
                    onChange={(e) => setCustom(f.key, e.target.value)}
                  />
                </Field>
              ))}
            </div>
            <div className="mt-3 flex gap-2">
              <Input
                placeholder="New category name…"
                value={newFieldLabel}
                onChange={(e) => setNewFieldLabel(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void addCustomField()}
              />
              <Button variant="secondary" onClick={() => void addCustomField()}>
                <Plus className="h-4 w-4" /> Add
              </Button>
            </div>
          </Card>

          <Card className="p-4">
            <h2 className="mb-3 text-sm font-semibold text-slate-700">Notes</h2>
            <Textarea
              rows={4}
              placeholder="How you met, things they care about, follow-ups…"
              value={contact.notes ?? ""}
              onChange={(e) => setField("notes", e.target.value)}
            />
          </Card>

          <div className="flex items-center gap-3">
            <Button onClick={() => void save()} busy={saving}>
              Save changes
            </Button>
            {savedAt && Date.now() - savedAt < 4000 && (
              <span className="text-sm font-medium text-emerald-600">Saved ✓</span>
            )}
            {error && <span className="text-sm text-red-600">{error}</span>}
          </div>
        </div>

        {/* Right column: organization + history */}
        <div className="space-y-4">
          <Card className="p-4">
            <h2 className="mb-3 text-sm font-semibold text-slate-700">Bin</h2>
            <Select
              value={contact.bin_id ?? ""}
              onChange={(e) => setField("bin_id", e.target.value)}
            >
              <option value="">No bin</option>
              {bins.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                  {b.anchor ? ` (${b.anchor})` : ""}
                </option>
              ))}
            </Select>
            <p className="mt-1.5 text-xs text-slate-400">
              Bins are exclusive — a person lives in exactly one.
            </p>

            <h2 className="mb-2 mt-4 text-sm font-semibold text-slate-700">Groups</h2>
            {contact.bin_id ? (
              binGroups.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {binGroups.map((g) => {
                    const active = memberGroupIds.has(g.id);
                    return (
                      <button
                        key={g.id}
                        onClick={() => void toggleGroup(g.id)}
                        className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                          active
                            ? "border-blue-600 bg-blue-600 text-white"
                            : "border-slate-300 text-slate-600 hover:border-blue-400"
                        }`}
                      >
                        {g.name}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-slate-400">
                  This bin has no groups yet — create some in Bins &amp; Groups.
                </p>
              )
            ) : (
              <p className="text-xs text-slate-400">Pick a bin first, then tag groups.</p>
            )}
            <p className="mt-2 text-xs text-slate-400">
              Save changes to persist the bin; group tags apply instantly.
            </p>
          </Card>

          <Card className="p-4">
            <h2 className="mb-3 text-sm font-semibold text-slate-700">Activity</h2>
            <dl className="space-y-1.5 text-sm">
              <div className="flex justify-between">
                <dt className="text-slate-500">Last spoke</dt>
                <dd className="font-medium text-slate-700">{relTime(lastInteraction(contact))}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Last email (either way)</dt>
                <dd className="text-slate-600">{relTime(contact.last_email_at)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Last meeting</dt>
                <dd className="text-slate-600">{relTime(contact.last_meeting_at)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-slate-500">Last sent via app</dt>
                <dd className="text-slate-600">{relTime(contact.last_contacted_at)}</dd>
              </div>
            </dl>
            <p className="mt-2 text-xs text-slate-400">
              Email &amp; meeting dates come from “Sync activity” on the Contacts page.
            </p>
          </Card>

          <Card className="p-4">
            <h2 className="mb-3 text-sm font-semibold text-slate-700">Email history</h2>
            {gmailHistory && gmailHistory.length > 0 ? (
              <ul className="space-y-2.5">
                {gmailHistory.map((m) => (
                  <li key={m.id} className="text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium text-slate-700">{m.subject}</span>
                      <Badge color={m.direction === "sent" ? "blue" : "slate"}>
                        {m.direction}
                      </Badge>
                    </div>
                    <div className="text-xs text-slate-400">
                      {new Date(m.date).toLocaleString()}
                    </div>
                  </li>
                ))}
              </ul>
            ) : gmailHistory ? (
              <p className="text-sm text-slate-400">
                No Gmail conversations found with {contact.email}.
              </p>
            ) : !contact.email ? (
              <p className="text-sm text-slate-400">Add an email to see history.</p>
            ) : historyNote ? (
              <p className="text-sm text-slate-400">{historyNote}</p>
            ) : (
              <p className="text-sm text-slate-400">Loading from Gmail…</p>
            )}

            {history.length > 0 && (
              <p className="mt-3 border-t border-slate-100 pt-2 text-xs text-slate-400">
                {history.length} sent through the app
                {history.some((h) => h.campaign_id) && " (incl. drip sends)"}.
              </p>
            )}
          </Card>
        </div>
      </div>

      {showCompose && (
        <ComposeModal
          contact={contact}
          onClose={() => setShowCompose(false)}
          onSent={() => void load()}
        />
      )}
    </div>
  );
}
