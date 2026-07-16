import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Mail, Plus, Trash2 } from "lucide-react";
import { supabase } from "../lib/supabase";
import {
  contactName,
  type Bin,
  type Campaign,
  type CampaignRecipient,
  type CampaignStatus,
  type Contact,
  type ContactGroup,
  type FollowUp,
  type Group,
  type Profile,
} from "../lib/types";
import {
  CONTACT_TOKEN_FIELDS,
  extractTokens,
  TOKEN_ALIASES,
  templateVars,
} from "../lib/template";
import {
  minutesToLabel,
  myTimezone,
  resolveContactTimezones,
  scheduleInstant,
} from "../lib/schedule";
import { splitDisplayName } from "../lib/people";
import { useAuth } from "../hooks/useAuth";
import { Badge, Button, Card, EmptyState, Field, Input, Modal, PageHeader, Select, Spinner, Textarea } from "../components/ui";

const statusColor: Record<CampaignStatus, "slate" | "blue" | "green" | "amber"> = {
  draft: "slate",
  active: "green",
  paused: "amber",
  completed: "blue",
};

export default function Campaigns() {
  const navigate = useNavigate();
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [recipients, setRecipients] = useState<Pick<CampaignRecipient, "campaign_id" | "status">[]>([]);
  const [loading, setLoading] = useState(true);
  const [showNew, setShowNew] = useState(false);

  async function load() {
    const [c, r] = await Promise.all([
      supabase.from("campaigns").select("*").order("created_at", { ascending: false }),
      supabase.from("campaign_recipients").select("campaign_id, status"),
    ]);
    setCampaigns((c.data as Campaign[]) ?? []);
    setRecipients((r.data as Pick<CampaignRecipient, "campaign_id" | "status">[]) ?? []);
    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, []);

  const progress = useMemo(() => {
    const map = new Map<string, { sent: number; total: number }>();
    for (const r of recipients) {
      const entry = map.get(r.campaign_id) ?? { sent: 0, total: 0 };
      entry.total++;
      if (r.status === "sent") entry.sent++;
      map.set(r.campaign_id, entry);
    }
    return map;
  }, [recipients]);

  if (loading) return <Spinner label="Loading campaigns…" />;

  return (
    <div>
      <PageHeader
        title="Campaigns"
        subtitle="Drip outreach — recipients get the email one at a time, spaced out so it never looks like a blast."
        actions={
          <Button onClick={() => setShowNew(true)}>
            <Plus className="h-4 w-4" /> New campaign
          </Button>
        }
      />

      {campaigns.length === 0 ? (
        <EmptyState
          title="No campaigns yet"
          hint="Pick a set of people (a group, a company, a bin), write one templated email with per-person fields, and it goes out on a schedule — e.g. one per week, at their local morning."
          action={
            <Button onClick={() => setShowNew(true)}>
              <Mail className="h-4 w-4" /> Create your first campaign
            </Button>
          }
        />
      ) : (
        <div className="space-y-2.5">
          {campaigns.map((c) => {
            const p = progress.get(c.id) ?? { sent: 0, total: 0 };
            const pct = p.total > 0 ? Math.round((p.sent / p.total) * 100) : 0;
            return (
              <Card
                key={c.id}
                className="cursor-pointer p-4 transition-colors hover:border-blue-300"
              >
                <div onClick={() => navigate(`/campaigns/${c.id}`)}>
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="truncate font-semibold text-slate-800">{c.name}</h3>
                        <Badge color={statusColor[c.status]}>{c.status}</Badge>
                        {(c.follow_ups?.length ?? 0) > 0 && (
                          <Badge color="blue">+{c.follow_ups.length} follow-up{c.follow_ups.length === 1 ? "" : "s"}</Badge>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-sm text-slate-500">{c.subject}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-sm font-medium text-slate-700">
                        {p.sent}/{p.total} done
                      </div>
                      <div className="text-xs text-slate-400">
                        every {c.interval_days} day{c.interval_days === 1 ? "" : "s"}
                      </div>
                    </div>
                  </div>
                  <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-blue-600 transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {showNew && (
        <NewCampaignModal
          onClose={() => setShowNew(false)}
          onCreated={(id) => navigate(`/campaigns/${id}`)}
        />
      )}
    </div>
  );
}

/* ═══════════════ New campaign wizard ═══════════════
   1 pick people → 2 write template → 3 personalize (mail-merge, keyboard-
   only) → 4 schedule & advanced (window, timezone, follow-ups)          */

const TOKEN_RE = /\{\{\s*([\w.]+)\s*\}\}|\[([\w.]+)\]|\{([\w.]+)\}/g;

function HighlightedPreview({
  text,
  vars,
}: {
  text: string;
  vars: Record<string, string>;
}) {
  const parts: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const m of text.matchAll(TOKEN_RE)) {
    parts.push(text.slice(last, m.index));
    const raw = (m[1] ?? m[2] ?? m[3]).trim();
    const canonical = TOKEN_ALIASES[raw] ?? raw;
    const value = vars[canonical] ?? vars[raw] ?? "";
    parts.push(
      value ? (
        <span key={key++} className="rounded bg-blue-100 px-0.5 text-blue-900">
          {value}
        </span>
      ) : (
        <span key={key++} className="rounded bg-amber-200 px-0.5 font-medium text-amber-900">
          [{raw}]
        </span>
      ),
    );
    last = (m.index ?? 0) + m[0].length;
  }
  parts.push(text.slice(last));
  return <div className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{parts}</div>;
}

interface WizardPerson {
  contact: Contact;
  blanks: string[]; // canonical contact tokens that are empty on this contact
  customs: string[]; // per-person custom tokens like "statement"
}

const toHHMM = (min: number) =>
  `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
const fromHHMM = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

function NewCampaignModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const { session } = useAuth();
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);

  // step 1: pick recipients
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [bins, setBins] = useState<Bin[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [memberships, setMemberships] = useState<ContactGroup[]>([]);
  const [binId, setBinId] = useState("");
  const [groupId, setGroupId] = useState("");
  const [company, setCompany] = useState("");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());

  // step 2: template
  const [name, setName] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("Hi [first_name],\n\n{statement}\n\nBest,\n{{my_name}}");

  // step 3: personalization
  const [wizPeople, setWizPeople] = useState<WizardPerson[]>([]);
  const [wizIndex, setWizIndex] = useState(0);
  const [mergeVars, setMergeVars] = useState<Record<string, Record<string, string>>>({});
  const [patches, setPatches] = useState<Record<string, Record<string, string>>>({});
  const fieldRefs = useRef<(HTMLInputElement | HTMLTextAreaElement | null)[]>([]);

  // step 4: schedule & advanced
  const [intervalDays, setIntervalDays] = useState(7);
  const [startDate, setStartDate] = useState(new Date().toISOString().slice(0, 10));
  const [windowStart, setWindowStart] = useState(540); // 9:00
  const [windowEnd, setWindowEnd] = useState(660); // 11:00
  const [tzMode, setTzMode] = useState<"recipient" | "mine">("recipient");
  const [followUps, setFollowUps] = useState<FollowUp[]>([]);

  const [busy, setBusy] = useState(false);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      supabase.from("contacts").select("*").not("email", "is", null).order("first_name"),
      supabase.from("bins").select("*").order("created_at"),
      supabase.from("groups").select("*").order("created_at"),
      supabase.from("contact_groups").select("*"),
      supabase.from("profiles").select("*").maybeSingle(),
    ]).then(([c, b, g, m, p]) => {
      setContacts((c.data as Contact[]) ?? []);
      setBins((b.data as Bin[]) ?? []);
      setGroups((g.data as Group[]) ?? []);
      setMemberships((m.data as ContactGroup[]) ?? []);
      setProfile((p.data as Profile) ?? null);
    });
  }, []);

  const groupMembers = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const m of memberships) {
      if (!map.has(m.group_id)) map.set(m.group_id, new Set());
      map.get(m.group_id)!.add(m.contact_id);
    }
    return map;
  }, [memberships]);

  const companies = useMemo(
    () => [...new Set(contacts.map((c) => c.company).filter(Boolean))].sort() as string[],
    [contacts],
  );

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return contacts.filter((c) => {
      if (binId && c.bin_id !== binId) return false;
      if (groupId && !groupMembers.get(groupId)?.has(c.id)) return false;
      if (company && c.company !== company) return false;
      if (needle) {
        const hay = [c.first_name, c.last_name, c.email, c.company, c.title]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [contacts, binId, groupId, company, search, groupMembers]);

  const pickedContacts = useMemo(
    () => contacts.filter((c) => picked.has(c.id)),
    [contacts, picked],
  );

  const tokens = useMemo(() => extractTokens(subject, body), [subject, body]);

  function togglePick(id: string) {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  }

  /* ── personalization plumbing ── */

  function effectiveContact(c: Contact): Contact {
    return { ...c, ...(patches[c.id] ?? {}) } as Contact;
  }

  function needsFor(c: Contact): { blanks: string[]; customs: string[] } {
    const ec = effectiveContact(c);
    const blanks = tokens.known.filter((t) => {
      if (t === "full_name") return !ec.first_name && !ec.last_name;
      const field = CONTACT_TOKEN_FIELDS[t] as keyof Contact;
      return !ec[field];
    });
    return { blanks, customs: tokens.custom };
  }

  function enterPersonalize() {
    const people: WizardPerson[] = pickedContacts
      .map((contact) => ({ contact, ...needsFor(contact) }))
      .filter((p) => p.blanks.length > 0 || p.customs.length > 0);
    if (people.length === 0) {
      setStep(4);
      return;
    }
    setWizPeople(people);
    setWizIndex(0);
    setStep(3);
  }

  function setBlank(contactId: string, token: string, value: string) {
    setPatches((prev) => {
      const patch = { ...(prev[contactId] ?? {}) };
      if (token === "full_name") {
        const { first, last } = splitDisplayName(value);
        patch.first_name = first ?? "";
        patch.last_name = last ?? "";
      } else {
        patch[CONTACT_TOKEN_FIELDS[token]] = value;
      }
      return { ...prev, [contactId]: patch };
    });
  }

  function blankValue(contactId: string, token: string): string {
    const patch = patches[contactId] ?? {};
    if (token === "full_name") {
      return [patch.first_name, patch.last_name].filter(Boolean).join(" ");
    }
    return patch[CONTACT_TOKEN_FIELDS[token]] ?? "";
  }

  function setCustom(contactId: string, token: string, value: string) {
    setMergeVars((prev) => ({
      ...prev,
      [contactId]: { ...(prev[contactId] ?? {}), [token]: value },
    }));
  }

  const person = wizPeople[wizIndex];
  const personFieldCount = person ? person.blanks.length + person.customs.length : 0;

  useEffect(() => {
    // keyboard-first: focus the first field whenever the person changes
    fieldRefs.current = fieldRefs.current.slice(0, personFieldCount);
    const t = setTimeout(() => fieldRefs.current[0]?.focus(), 30);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wizIndex, step]);

  function advanceFrom(fieldIdx: number) {
    if (fieldIdx + 1 < personFieldCount) {
      fieldRefs.current[fieldIdx + 1]?.focus();
    } else if (wizIndex + 1 < wizPeople.length) {
      setWizIndex(wizIndex + 1);
    } else {
      setStep(4);
    }
  }

  function fieldKeyDown(e: React.KeyboardEvent, fieldIdx: number) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      advanceFrom(fieldIdx);
    }
  }

  /* ── create ── */

  async function create() {
    if (!session) return;
    if (!name.trim() || !subject.trim() || !body.trim()) {
      setError("Name, subject and body are required.");
      return;
    }
    if (windowEnd <= windowStart) {
      setError("The send window must end after it starts.");
      return;
    }
    for (const fu of followUps) {
      if (!fu.subject.trim() || !fu.body.trim() || fu.days_after < 1) {
        setError("Every follow-up needs a subject, a body and at least 1 day of spacing.");
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      // 1. write any blank-field fixes back to the contacts themselves
      setBusyLabel("Saving contact fixes…");
      for (const [contactId, patch] of Object.entries(patches)) {
        const clean = Object.fromEntries(
          Object.entries(patch).map(([k, v]) => [k, v.trim() || null]),
        );
        if (Object.keys(clean).length > 0) {
          await supabase.from("contacts").update(clean).eq("id", contactId);
        }
      }

      // 2. figure out each recipient's timezone (from their city)
      setBusyLabel("Working out local send times…");
      const tzMap =
        tzMode === "recipient"
          ? await resolveContactTimezones(pickedContacts)
          : new Map<string, string | null>();

      // 3. create the campaign
      setBusyLabel("Creating campaign…");
      const startAt = new Date(`${startDate}T00:00:00`);
      const { data: campaign, error: cErr } = await supabase
        .from("campaigns")
        .insert({
          user_id: session.user.id,
          name: name.trim(),
          subject: subject.trim(),
          body,
          interval_days: intervalDays,
          start_at: startAt.toISOString(),
          status: "draft",
          follow_ups: followUps,
          send_window_start: windowStart,
          send_window_end: windowEnd,
          use_recipient_timezone: tzMode === "recipient",
          owner_timezone: myTimezone(),
        })
        .select()
        .single();
      if (cErr) throw new Error(cErr.message);

      // 4. schedule recipients: day i×interval, random time in window, their tz
      const ids = pickedContacts.map((c) => c.id);
      const rows = ids.map((contactId, i) => {
        const tz = tzMode === "recipient" ? (tzMap.get(contactId) ?? null) : null;
        return {
          campaign_id: campaign.id,
          user_id: session.user.id,
          contact_id: contactId,
          position: i,
          stage: 0,
          scheduled_at: scheduleInstant(startAt, i * intervalDays, windowStart, windowEnd, tz),
          merge_vars: mergeVars[contactId] ?? {},
          timezone: tz,
        };
      });
      if (rows.length > 0) {
        const { error: rErr } = await supabase.from("campaign_recipients").insert(rows);
        if (rErr) throw new Error(rErr.message);
      }
      onCreated(campaign.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create campaign");
      setBusy(false);
      setBusyLabel(null);
    }
  }

  /* ── render ── */

  const titles = {
    1: "New campaign — pick people",
    2: "New campaign — write the email",
    3: `Personalize — ${wizIndex + 1} of ${wizPeople.length}`,
    4: "New campaign — schedule & sending",
  } as const;

  return (
    <Modal title={titles[step]} onClose={onClose} wide>
      {step === 1 && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Input
              className="w-48"
              placeholder="Search people…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Select className="w-40" value={binId} onChange={(e) => setBinId(e.target.value)}>
              <option value="">All bins</option>
              {bins.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
            <Select className="w-40" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
              <option value="">All groups</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </Select>
            <Select className="w-44" value={company} onChange={(e) => setCompany(e.target.value)}>
              <option value="">All companies</option>
              {companies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
            <Button
              variant="secondary"
              onClick={() => setPicked(new Set([...picked, ...filtered.map((c) => c.id)]))}
            >
              Select all {filtered.length}
            </Button>
          </div>

          <div className="max-h-72 overflow-y-auto rounded-md border border-slate-200">
            {filtered.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-slate-400">
                No contacts with an email match these filters.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {filtered.map((c) => (
                  <li
                    key={c.id}
                    className={`flex cursor-pointer items-center gap-3 px-3 py-2 ${
                      picked.has(c.id) ? "bg-blue-100/60" : "hover:bg-blue-50/50"
                    }`}
                    onClick={() => togglePick(c.id)}
                  >
                    <input type="checkbox" readOnly checked={picked.has(c.id)} />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-slate-700">
                        {contactName(c)}
                      </div>
                      <div className="truncate text-xs text-slate-400">
                        {[c.title, c.company].filter(Boolean).join(" · ") || c.email}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex items-center justify-between">
            <span className="text-sm text-slate-500">{picked.size} selected</span>
            <Button disabled={picked.size === 0} onClick={() => setStep(2)}>
              Next: write the email
            </Button>
          </div>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-3">
          <Field label="Campaign name">
            <Input
              placeholder='e.g. "RBC coffee chats — fall"'
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </Field>
          <Field label="Subject">
            <Input
              placeholder="Quick question from a fellow [city] person"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
            />
          </Field>
          <Field
            label="Body"
            hint="Contact fields: [first_name] [name] [company] [title] [city] {{my_name}}. Anything else — like {statement} — becomes a per-person field you fill in next, mail-merge style."
          >
            <Textarea rows={9} value={body} onChange={(e) => setBody(e.target.value)} />
          </Field>

          {(tokens.known.length > 0 || tokens.custom.length > 0) && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-slate-400">Fields found:</span>
              {tokens.known.map((t) => (
                <Badge key={t} color="blue">
                  {t}
                </Badge>
              ))}
              {tokens.custom.map((t) => (
                <Badge key={t} color="amber">
                  {t} · per person
                </Badge>
              ))}
            </div>
          )}

          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex justify-between">
            <Button variant="secondary" onClick={() => setStep(1)}>
              Back
            </Button>
            <Button
              onClick={() => {
                if (!subject.trim() || !body.trim()) {
                  setError("Subject and body are required.");
                  return;
                }
                setError(null);
                enterPersonalize();
              }}
            >
              Next: personalize
            </Button>
          </div>
        </div>
      )}

      {step === 3 && person && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm font-semibold text-slate-800">
                {contactName(person.contact)}
              </div>
              <div className="text-xs text-slate-400">
                {[person.contact.title, person.contact.company].filter(Boolean).join(" · ") ||
                  person.contact.email}
              </div>
            </div>
            <div className="text-xs text-slate-400">
              Enter ↵ moves on · Shift+Enter = new line
            </div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-3">
              {person.blanks.map((token, i) => (
                <Field
                  key={token}
                  label={`${token.replace(/_/g, " ")} — blank on this contact`}
                  hint="Saved back to the contact record."
                >
                  <Input
                    ref={(el) => {
                      fieldRefs.current[i] = el;
                    }}
                    value={blankValue(person.contact.id, token)}
                    onChange={(e) => setBlank(person.contact.id, token, e.target.value)}
                    onKeyDown={(e) => fieldKeyDown(e, i)}
                  />
                </Field>
              ))}
              {person.customs.map((token, i) => {
                const idx = person.blanks.length + i;
                return (
                  <Field key={token} label={`{${token}} for this person`}>
                    <Textarea
                      ref={(el) => {
                        fieldRefs.current[idx] = el;
                      }}
                      rows={3}
                      value={mergeVars[person.contact.id]?.[token] ?? ""}
                      onChange={(e) => setCustom(person.contact.id, token, e.target.value)}
                      onKeyDown={(e) => fieldKeyDown(e, idx)}
                    />
                  </Field>
                );
              })}
            </div>

            <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
              <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
                Preview
              </div>
              <HighlightedPreview
                text={body}
                vars={{
                  ...templateVars(effectiveContact(person.contact), profile),
                  ...(mergeVars[person.contact.id] ?? {}),
                }}
              />
            </div>
          </div>

          <div className="flex items-center justify-between">
            <div className="flex gap-2">
              <Button
                variant="secondary"
                onClick={() => (wizIndex > 0 ? setWizIndex(wizIndex - 1) : setStep(2))}
              >
                Back
              </Button>
              <Button variant="ghost" onClick={() => advanceFrom(personFieldCount - 1)}>
                Skip person
              </Button>
            </div>
            <Button onClick={() => advanceFrom(personFieldCount - 1)}>
              {wizIndex + 1 < wizPeople.length ? "Next person" : "Next: schedule"}
            </Button>
          </div>
        </div>
      )}

      {step === 4 && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="First send date">
              <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </Field>
            <Field label="Days between people" hint="One person per interval — keeps it personal.">
              <Input
                type="number"
                min={1}
                value={intervalDays}
                onChange={(e) => setIntervalDays(Math.max(1, Number(e.target.value)))}
              />
            </Field>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Send window — from" hint="Each send picks a random time inside the window.">
              <Input
                type="time"
                value={toHHMM(windowStart)}
                onChange={(e) => setWindowStart(fromHHMM(e.target.value))}
              />
            </Field>
            <Field label="Send window — to">
              <Input
                type="time"
                value={toHHMM(windowEnd)}
                onChange={(e) => setWindowEnd(fromHHMM(e.target.value))}
              />
            </Field>
          </div>

          <Field label="Whose clock?">
            <div className="space-y-1.5 text-sm text-slate-700">
              <label className="flex items-start gap-2">
                <input
                  type="radio"
                  className="mt-0.5"
                  checked={tzMode === "recipient"}
                  onChange={() => setTzMode("recipient")}
                />
                <span>
                  <span className="font-medium">Their local time</span>{" "}
                  <span className="text-slate-400">
                    — inferred from each contact's city (no city or no match → falls back to
                    your time)
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-2">
                <input
                  type="radio"
                  className="mt-0.5"
                  checked={tzMode === "mine"}
                  onChange={() => setTzMode("mine")}
                />
                <span>
                  <span className="font-medium">My local time</span>{" "}
                  <span className="text-slate-400">({myTimezone()})</span>
                </span>
              </label>
            </div>
          </Field>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Follow-ups
              </span>
              {followUps.length < 3 && (
                <button
                  className="text-xs font-medium text-blue-700 hover:underline"
                  onClick={() =>
                    setFollowUps([
                      ...followUps,
                      {
                        subject: subject.trim() ? `Re: ${subject.trim()}` : "",
                        body: "Hi [first_name],\n\nJust floating this back to the top of your inbox — I know things get busy.\n\nBest,\n{{my_name}}",
                        days_after: 7,
                      },
                    ])
                  }
                >
                  + Add follow-up
                </button>
              )}
            </div>
            {followUps.length === 0 ? (
              <p className="text-xs text-slate-400">
                None — the campaign sends one email per person. Follow-ups are skipped
                automatically for anyone who already replied.
              </p>
            ) : (
              <div className="space-y-3">
                {followUps.map((fu, i) => (
                  <Card key={i} className="space-y-2 p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-slate-700">
                        Follow-up {i + 1}
                      </span>
                      <div className="flex items-center gap-2 text-sm text-slate-500">
                        after
                        <Input
                          type="number"
                          min={1}
                          className="w-16"
                          value={fu.days_after}
                          onChange={(e) => {
                            const next = [...followUps];
                            next[i] = { ...fu, days_after: Math.max(1, Number(e.target.value)) };
                            setFollowUps(next);
                          }}
                        />
                        days
                        <button
                          className="rounded p-1 text-slate-300 hover:bg-red-50 hover:text-red-600"
                          onClick={() => setFollowUps(followUps.filter((_, j) => j !== i))}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <Input
                      placeholder="Subject"
                      value={fu.subject}
                      onChange={(e) => {
                        const next = [...followUps];
                        next[i] = { ...fu, subject: e.target.value };
                        setFollowUps(next);
                      }}
                    />
                    <Textarea
                      rows={4}
                      value={fu.body}
                      onChange={(e) => {
                        const next = [...followUps];
                        next[i] = { ...fu, body: e.target.value };
                        setFollowUps(next);
                      }}
                    />
                  </Card>
                ))}
                <p className="text-xs text-slate-400">
                  Follow-ups use the same fields (and your per-person {"{"}…{"}"} values), and
                  are skipped automatically when the person has replied since your last email.
                </p>
              </div>
            )}
          </div>

          <p className="text-xs text-slate-400">
            {picked.size} recipients · first emails land between {minutesToLabel(windowStart)}{" "}
            and {minutesToLabel(windowEnd)}
            {tzMode === "recipient" ? " in each person's local time" : ` your time`} · created
            as a draft — you activate it from its page.
          </p>

          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex justify-between">
            <Button
              variant="secondary"
              onClick={() => (wizPeople.length > 0 ? setStep(3) : setStep(2))}
            >
              Back
            </Button>
            <Button onClick={() => void create()} busy={busy}>
              {busy && busyLabel ? busyLabel : "Create campaign"}
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
