import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Mail, Plus } from "lucide-react";
import { supabase } from "../lib/supabase";
import {
  contactName,
  type Bin,
  type Campaign,
  type CampaignRecipient,
  type CampaignStatus,
  type Contact,
  type ContactGroup,
  type Group,
} from "../lib/types";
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
          hint="Pick a set of people (a group, a company, a bin), write one templated email, and it goes out on a schedule — e.g. one per week."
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
                      </div>
                      <p className="mt-0.5 truncate text-sm text-slate-500">{c.subject}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-sm font-medium text-slate-700">
                        {p.sent}/{p.total} sent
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

function NewCampaignModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const { session } = useAuth();
  const [step, setStep] = useState<1 | 2>(1);

  // step 1: pick recipients
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [bins, setBins] = useState<Bin[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [memberships, setMemberships] = useState<ContactGroup[]>([]);
  const [binId, setBinId] = useState("");
  const [groupId, setGroupId] = useState("");
  const [company, setCompany] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());

  // step 2: message + schedule
  const [name, setName] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState(
    "Hi {{first_name}},\n\n\n\nBest,\n{{my_name}}",
  );
  const [intervalDays, setIntervalDays] = useState(7);
  const [startDate, setStartDate] = useState(new Date().toISOString().slice(0, 10));

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      supabase.from("contacts").select("*").not("email", "is", null).order("first_name"),
      supabase.from("bins").select("*").order("created_at"),
      supabase.from("groups").select("*").order("created_at"),
      supabase.from("contact_groups").select("*"),
    ]).then(([c, b, g, m]) => {
      setContacts((c.data as Contact[]) ?? []);
      setBins((b.data as Bin[]) ?? []);
      setGroups((g.data as Group[]) ?? []);
      setMemberships((m.data as ContactGroup[]) ?? []);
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

  const filtered = useMemo(
    () =>
      contacts.filter((c) => {
        if (binId && c.bin_id !== binId) return false;
        if (groupId && !groupMembers.get(groupId)?.has(c.id)) return false;
        if (company && c.company !== company) return false;
        return true;
      }),
    [contacts, binId, groupId, company, groupMembers],
  );

  function togglePick(id: string) {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  }

  async function create() {
    if (!session) return;
    if (!name.trim() || !subject.trim() || !body.trim()) {
      setError("Name, subject and body are required.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const startAt = new Date(`${startDate}T09:00:00`);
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
        })
        .select()
        .single();
      if (cErr) throw new Error(cErr.message);

      const ids = [...picked];
      const rows = ids.map((contactId, i) => ({
        campaign_id: campaign.id,
        user_id: session.user.id,
        contact_id: contactId,
        position: i,
        scheduled_at: new Date(
          startAt.getTime() + i * intervalDays * 24 * 60 * 60 * 1000,
        ).toISOString(),
      }));
      if (rows.length > 0) {
        const { error: rErr } = await supabase.from("campaign_recipients").insert(rows);
        if (rErr) throw new Error(rErr.message);
      }
      onCreated(campaign.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create campaign");
      setBusy(false);
    }
  }

  return (
    <Modal title={step === 1 ? "New campaign — pick people" : "New campaign — message"} onClose={onClose} wide>
      {step === 1 ? (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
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
              onClick={() => setPicked(new Set(filtered.map((c) => c.id)))}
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
                    className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-blue-50/50"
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
      ) : (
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
              placeholder="Quick question from a fellow {{city}} person"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
            />
          </Field>
          <Field
            label="Body"
            hint="Placeholders: {{first_name}} {{last_name}} {{company}} {{title}} {{city}} {{my_name}} {{my_headline}} — filled per recipient at send time."
          >
            <Textarea rows={8} value={body} onChange={(e) => setBody(e.target.value)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Days between sends" hint="One email per interval — keeps it personal.">
              <Input
                type="number"
                min={1}
                value={intervalDays}
                onChange={(e) => setIntervalDays(Math.max(1, Number(e.target.value)))}
              />
            </Field>
            <Field label="First send date" hint="Sends go out at ~9:00 your time.">
              <Input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </Field>
          </div>
          <p className="text-xs text-slate-400">
            {picked.size} recipients · last email lands ~
            {new Date(
              new Date(`${startDate}T09:00:00`).getTime() +
                Math.max(0, picked.size - 1) * intervalDays * 86400000,
            ).toLocaleDateString()}
            . The campaign is created as a draft — you activate it from its page.
          </p>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex justify-between">
            <Button variant="secondary" onClick={() => setStep(1)}>
              Back
            </Button>
            <Button onClick={() => void create()} busy={busy}>
              Create campaign
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
