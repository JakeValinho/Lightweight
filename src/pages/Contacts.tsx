import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowUpDown,
  Briefcase,
  CalendarDays,
  ChevronDown,
  FileSpreadsheet,
  GitMerge,
  Inbox,
  Linkedin,
  Mail,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  Users,
  Wand2,
  X,
} from "lucide-react";
import { invalidateStore, useStore } from "../lib/store";
import { supabase } from "../lib/supabase";
import { contactName, lastInteraction, type Bin, type Contact } from "../lib/types";
import { relTime } from "../lib/time";
import { guessEmailType } from "../lib/people";
import { CSV_PRESETS, type CsvPreset } from "../lib/csv";
import { ReauthError, syncActivity } from "../lib/google-sync";
import { useAuth } from "../hooks/useAuth";
import { Badge, Button, Card, EmptyState, Field, Input, Modal, PageHeader, Select, Spinner } from "../components/ui";
import CsvImportModal from "../components/CsvImportModal";
import GoogleImportModal from "../components/GoogleImportModal";
import GmailScanModal from "../components/GmailScanModal";
import CalendarScanModal from "../components/CalendarScanModal";
import MergeModal from "../components/MergeModal";
import InferEmailsModal from "../components/InferEmailsModal";
import ComposeModal from "../components/ComposeModal";

type SortKey = "name" | "company" | "city" | "last_spoke";

export default function Contacts() {
  const { session, signInWithGoogle } = useAuth();
  const navigate = useNavigate();

  const { contacts, bins, groups, memberships, loaded } = useStore();

  const [q, setQ] = useState("");
  const [company, setCompany] = useState("");
  const [city, setCity] = useState("");
  const [binId, setBinId] = useState("");
  const [groupId, setGroupId] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortAsc, setSortAsc] = useState(true);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deleteMode, setDeleteMode] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [csvPreset, setCsvPreset] = useState<CsvPreset | null>(null);
  const [showGoogle, setShowGoogle] = useState(false);
  const [showGmailScan, setShowGmailScan] = useState(false);
  const [showCalendarScan, setShowCalendarScan] = useState(false);
  const [showMerge, setShowMerge] = useState(false);
  const [showInfer, setShowInfer] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [composeFor, setComposeFor] = useState<Contact | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncNeedsReauth, setSyncNeedsReauth] = useState(false);

  async function runActivitySync() {
    if (!session) return;
    setSyncBusy(true);
    setSyncMsg("Syncing Gmail & Calendar…");
    setSyncNeedsReauth(false);
    try {
      const res = await syncActivity(session, contacts, (p) =>
        setSyncMsg(`Reading mail… ${p.done}/${p.total}`),
      );
      setSyncMsg(
        `Updated ${res.emailsUpdated} email date${res.emailsUpdated === 1 ? "" : "s"}, ${res.meetingsUpdated} meeting date${res.meetingsUpdated === 1 ? "" : "s"}.`,
      );
      await invalidateStore();
    } catch (e) {
      if (e instanceof ReauthError) {
        setSyncNeedsReauth(true);
        setSyncMsg(null);
      } else {
        setSyncMsg(e instanceof Error ? e.message : "Sync failed");
      }
    } finally {
      setSyncBusy(false);
    }
  }

  const companies = useMemo(
    () => [...new Set(contacts.map((c) => c.company).filter(Boolean))].sort() as string[],
    [contacts],
  );
  const cities = useMemo(
    () => [...new Set(contacts.map((c) => c.city).filter(Boolean))].sort() as string[],
    [contacts],
  );

  const groupMembers = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const m of memberships) {
      if (!map.has(m.group_id)) map.set(m.group_id, new Set());
      map.get(m.group_id)!.add(m.contact_id);
    }
    return map;
  }, [memberships]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = contacts.filter((c) => {
      if (needle) {
        const hay = [c.first_name, c.last_name, c.email, c.company, c.title, c.city]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      if (company && c.company !== company) return false;
      if (city && c.city !== city) return false;
      if (binId && c.bin_id !== binId) return false;
      if (groupId && !groupMembers.get(groupId)?.has(c.id)) return false;
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortKey === "last_spoke") {
        // "never" counts as the oldest possible conversation, not missing data
        const av = lastInteraction(a) ?? "0000";
        const bv = lastInteraction(b) ?? "0000";
        return sortAsc ? av.localeCompare(bv) : bv.localeCompare(av);
      }
      let av: string, bv: string;
      if (sortKey === "name") {
        av = contactName(a).toLowerCase();
        bv = contactName(b).toLowerCase();
      } else {
        av = (a[sortKey] ?? "").toLowerCase();
        bv = (b[sortKey] ?? "").toLowerCase();
      }
      if (!av && bv) return 1;
      if (av && !bv) return -1;
      return sortAsc ? av.localeCompare(bv) : bv.localeCompare(av);
    });
  }, [contacts, q, company, city, binId, groupId, groupMembers, sortKey, sortAsc]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortAsc(!sortAsc);
    else {
      setSortKey(key);
      setSortAsc(true);
    }
  }

  // spreadsheet-style selection: shift+click extends from the last click
  const lastClickIdx = useRef<number | null>(null);
  useEffect(() => {
    lastClickIdx.current = null; // list changed — old row index means nothing
  }, [filtered]);

  function selectWithRange(index: number, id: string, shift: boolean) {
    const next = new Set(selected);
    const willSelect = !next.has(id);
    if (shift && lastClickIdx.current !== null) {
      const lo = Math.min(lastClickIdx.current, index);
      const hi = Math.max(lastClickIdx.current, index);
      for (let i = lo; i <= hi; i++) {
        const cid = filtered[i]?.id;
        if (!cid) continue;
        if (willSelect) next.add(cid);
        else next.delete(cid);
      }
    } else if (willSelect) next.add(id);
    else next.delete(id);
    lastClickIdx.current = index;
    setSelected(next);
  }

  const allVisibleSelected = filtered.length > 0 && filtered.every((c) => selected.has(c.id));

  async function bulkAssignBin(newBinId: string) {
    setBulkBusy(true);
    await supabase
      .from("contacts")
      .update({ bin_id: newBinId || null })
      .in("id", [...selected]);
    setSelected(new Set());
    await invalidateStore();
    setBulkBusy(false);
  }

  async function bulkAddToGroup(gid: string) {
    if (!gid || !session) return;
    const group = groups.find((g) => g.id === gid);
    if (!group) return;
    setBulkBusy(true);
    const ids = [...selected];
    // groups only exist inside their bin — move everyone there first
    // (the DB rejects cross-bin tags; moving bins drops old-bin tags)
    const toMove = ids.filter(
      (cid) => contacts.find((c) => c.id === cid)?.bin_id !== group.bin_id,
    );
    for (let i = 0; i < toMove.length; i += 200) {
      await supabase
        .from("contacts")
        .update({ bin_id: group.bin_id })
        .in("id", toMove.slice(i, i + 200));
    }
    const rows = ids.map((cid) => ({
      contact_id: cid,
      group_id: gid,
      user_id: session.user.id,
    }));
    for (let i = 0; i < rows.length; i += 500) {
      await supabase
        .from("contact_groups")
        .upsert(rows.slice(i, i + 500), {
          onConflict: "contact_id,group_id",
          ignoreDuplicates: true,
        });
    }
    setSelected(new Set());
    await invalidateStore();
    setBulkBusy(false);
  }

  async function bulkDelete() {
    if (!confirm(`Delete ${selected.size} contact(s)? This can't be undone.`)) return;
    setBulkBusy(true);
    await supabase.from("contacts").delete().in("id", [...selected]);
    setSelected(new Set());
    await invalidateStore();
    setBulkBusy(false);
  }

  function toggleDeleteMode() {
    setDeleteMode(!deleteMode);
    setSelected(new Set()); // selection semantics change between modes
  }

  const binById = useMemo(() => new Map(bins.map((b) => [b.id, b])), [bins]);

  if (!loaded) return <Spinner label="Loading contacts…" />;

  return (
    <div>
      <PageHeader
        title="Contacts"
        subtitle={`${contacts.length} people in your network`}
        actions={
          <>
            <Button
              variant="ghost"
              title="Sync last-emailed and last-meeting dates from Gmail & Calendar"
              onClick={() => void runActivitySync()}
              busy={syncBusy}
            >
              <RefreshCw className="h-4 w-4" /> Sync activity
            </Button>
            <div className="relative">
              <Button variant="secondary" onClick={() => setImportOpen(!importOpen)}>
                <Upload className="h-4 w-4" /> Import <ChevronDown className="h-3 w-3" />
              </Button>
              {importOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setImportOpen(false)} />
                  <div className="absolute right-0 z-20 mt-1 w-52 rounded-md border border-slate-200 bg-white py-1 shadow-lg">
                    {(
                      [
                        [Inbox, "Scan Gmail", () => setShowGmailScan(true)],
                        [CalendarDays, "Scan Calendar", () => setShowCalendarScan(true)],
                        [Users, "Google Contacts", () => setShowGoogle(true)],
                        [Linkedin, "LinkedIn export", () => setCsvPreset(CSV_PRESETS.linkedin)],
                        [Briefcase, "Outlook export", () => setCsvPreset(CSV_PRESETS.outlook)],
                        [FileSpreadsheet, "CSV file", () => setCsvPreset(CSV_PRESETS.csv)],
                      ] as const
                    ).map(([Icon, label, open]) => (
                      <button
                        key={label}
                        className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50"
                        onClick={() => {
                          setImportOpen(false);
                          open();
                        }}
                      >
                        <Icon className="h-4 w-4 text-slate-400" /> {label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
            <Button variant="secondary" onClick={() => setShowMerge(true)}>
              <GitMerge className="h-4 w-4" /> Merge
            </Button>
            <Button
              variant="secondary"
              title="Propose likely emails for contacts with a company but no email"
              onClick={() => setShowInfer(true)}
            >
              <Wand2 className="h-4 w-4" /> Infer emails
            </Button>
            <Button
              variant={deleteMode ? "danger" : "secondary"}
              onClick={toggleDeleteMode}
              title="Select contacts for deletion"
            >
              <Trash2 className="h-4 w-4" /> {deleteMode ? "Exit" : "Delete"}
            </Button>
            <Button onClick={() => setShowAdd(true)}>
              <Plus className="h-4 w-4" /> Add contact
            </Button>
          </>
        }
      />

      {(syncMsg || syncNeedsReauth) && (
        <div className="mb-3 flex items-center gap-3 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
          {syncNeedsReauth ? (
            <>
              <span>
                Reading Gmail/Calendar needs a fresh Google sign-in with the new permissions.
              </span>
              <Button variant="secondary" onClick={() => void signInWithGoogle()}>
                Reconnect Google
              </Button>
            </>
          ) : (
            <>
              <span>{syncMsg}</span>
              {!syncBusy && (
                <button className="text-blue-400 hover:text-blue-700" onClick={() => setSyncMsg(null)}>
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </>
          )}
        </div>
      )}

      {deleteMode && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <span>
            <span className="font-semibold">Delete mode</span> — click rows to select them
            {selected.size > 0 && (
              <>
                {" "}
                · <span className="font-semibold">{selected.size} selected</span>
              </>
            )}
          </span>
          <div className="flex gap-2">
            <Button
              variant="danger"
              disabled={selected.size === 0}
              busy={bulkBusy}
              onClick={() => void bulkDelete()}
            >
              <Trash2 className="h-4 w-4" /> Delete {selected.size || ""}
            </Button>
            <Button variant="secondary" onClick={toggleDeleteMode}>
              Done
            </Button>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
          <Input
            className="w-56 pl-8"
            placeholder="Search…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <Select className="w-40" value={company} onChange={(e) => setCompany(e.target.value)}>
          <option value="">All companies</option>
          {companies.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
        <Select className="w-36" value={city} onChange={(e) => setCity(e.target.value)}>
          <option value="">All cities</option>
          {cities.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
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
      </div>

      {/* Bulk action bar */}
      {selected.size > 0 && !deleteMode && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm">
          <span className="font-medium text-blue-900">{selected.size} selected</span>
          <Select
            className="w-44"
            defaultValue=""
            disabled={bulkBusy}
            onChange={(e) => {
              void bulkAssignBin(e.target.value);
              e.target.value = "";
            }}
          >
            <option value="" disabled>
              Move to bin…
            </option>
            <option value="">(remove from bin)</option>
            {bins.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
          <Select
            className="w-44"
            defaultValue=""
            disabled={bulkBusy}
            onChange={(e) => {
              void bulkAddToGroup(e.target.value);
              e.target.value = "";
            }}
          >
            <option value="" disabled>
              Add to group…
            </option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
                {binById.get(g.bin_id) ? ` — ${binById.get(g.bin_id)!.name}` : ""}
              </option>
            ))}
          </Select>
          <span className="text-xs text-blue-700/60">
            Group tags live inside their bin — adding to a group moves people into that bin.
          </span>
          <Button variant="danger" onClick={() => void bulkDelete()} busy={bulkBusy}>
            Delete
          </Button>
          <Button variant="ghost" onClick={() => setSelected(new Set())}>
            Clear
          </Button>
        </div>
      )}

      {filtered.length === 0 ? (
        <EmptyState
          title={contacts.length === 0 ? "No contacts yet" : "Nothing matches those filters"}
          hint={
            contacts.length === 0
              ? "Scan your Gmail for people you actually talk to, import a CSV or Google Contacts, or add someone manually."
              : undefined
          }
          action={
            contacts.length === 0 ? (
              <Button onClick={() => setShowGmailScan(true)}>
                <Inbox className="h-4 w-4" /> Scan Gmail
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Card>
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="w-10 px-3 py-2.5">
                  <input
                    type="checkbox"
                    className="h-[18px] w-[18px] cursor-pointer align-middle accent-blue-600"
                    checked={allVisibleSelected}
                    onChange={() =>
                      setSelected(
                        allVisibleSelected ? new Set() : new Set(filtered.map((c) => c.id)),
                      )
                    }
                  />
                </th>
                {(
                  [
                    ["name", "Name"],
                    ["company", "Company"],
                    ["city", "City"],
                  ] as [SortKey, string][]
                ).map(([key, label]) => (
                  <th key={key} className="px-3 py-2.5">
                    <button
                      className="inline-flex items-center gap-1 hover:text-slate-800"
                      onClick={() => toggleSort(key)}
                    >
                      {label} <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                ))}
                <th className="px-3 py-2.5">Bin</th>
                <th className="px-3 py-2.5">
                  <button
                    className="inline-flex items-center gap-1 hover:text-slate-800"
                    title="Most recent of: email either direction, meeting, or app send. Ascending = longest-quiet first."
                    onClick={() => toggleSort("last_spoke")}
                  >
                    Last spoke <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="w-10 px-3 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((c, idx) => (
                <tr
                  key={c.id}
                  className={`cursor-pointer transition-colors ${
                    selected.has(c.id)
                      ? deleteMode
                        ? "bg-red-100/70 hover:bg-red-100"
                        : "bg-blue-100/60 hover:bg-blue-100/80"
                      : deleteMode
                        ? "hover:bg-red-50/60"
                        : "hover:bg-blue-50/50"
                  }`}
                  onMouseDown={(e) => {
                    if (e.shiftKey) e.preventDefault(); // no text-select on shift-click
                  }}
                  onClick={(e) =>
                    deleteMode
                      ? selectWithRange(idx, c.id, e.shiftKey)
                      : navigate(`/contacts/${c.id}`)
                  }
                >
                  {/* whole cell is the click target — much easier to hit */}
                  <td
                    className="w-10 cursor-pointer px-2 py-1"
                    onClick={(e) => {
                      e.stopPropagation();
                      selectWithRange(idx, c.id, e.shiftKey);
                    }}
                  >
                    <div className="flex items-center justify-center p-1.5">
                      <input
                        type="checkbox"
                        readOnly
                        checked={selected.has(c.id)}
                        className="pointer-events-none h-[18px] w-[18px] accent-blue-600"
                      />
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <div className="font-medium text-slate-800">{contactName(c)}</div>
                    <div className="text-xs text-slate-400">{c.title ?? c.email ?? ""}</div>
                  </td>
                  <td className="px-3 py-2 text-slate-600">{c.company ?? "—"}</td>
                  <td className="px-3 py-2 text-slate-600">{c.city ?? "—"}</td>
                  <td className="px-3 py-2">
                    {c.bin_id && binById.get(c.bin_id) ? (
                      <Badge color="blue">{binById.get(c.bin_id)!.name}</Badge>
                    ) : (
                      <span className="text-slate-300">—</span>
                    )}
                  </td>
                  <td
                    className="px-3 py-2 text-slate-500"
                    title={[
                      c.last_email_at && `email ${relTime(c.last_email_at)}`,
                      c.last_meeting_at && `meeting ${relTime(c.last_meeting_at)}`,
                      c.last_contacted_at && `sent via app ${relTime(c.last_contacted_at)}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  >
                    {relTime(lastInteraction(c))}
                  </td>
                  <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                    {!deleteMode && c.email && (
                      <button
                        className="rounded p-1 text-slate-400 hover:bg-blue-100 hover:text-blue-700"
                        title="Email"
                        onClick={() => setComposeFor(c)}
                      >
                        <Mail className="h-4 w-4" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {csvPreset && (
        <CsvImportModal
          bins={bins}
          preset={csvPreset}
          onClose={() => setCsvPreset(null)}
          onImported={() => void invalidateStore()}
        />
      )}
      {showGoogle && (
        <GoogleImportModal bins={bins} onClose={() => setShowGoogle(false)} onImported={() => void invalidateStore()} />
      )}
      {showGmailScan && (
        <GmailScanModal
          contacts={contacts}
          bins={bins}
          onClose={() => setShowGmailScan(false)}
          onImported={() => void invalidateStore()}
        />
      )}
      {showCalendarScan && (
        <CalendarScanModal
          contacts={contacts}
          bins={bins}
          onClose={() => setShowCalendarScan(false)}
          onImported={() => void invalidateStore()}
        />
      )}
      {showMerge && (
        <MergeModal
          contacts={contacts}
          bins={bins}
          onClose={() => setShowMerge(false)}
          onMerged={() => void invalidateStore()}
        />
      )}
      {showInfer && (
        <InferEmailsModal
          contacts={contacts}
          onClose={() => setShowInfer(false)}
          onApplied={() => void invalidateStore()}
        />
      )}
      {showAdd && (
        <AddContactModal
          bins={bins}
          onClose={() => setShowAdd(false)}
          onAdded={() => {
            setShowAdd(false);
            void invalidateStore();
          }}
        />
      )}
      {composeFor && (
        <ComposeModal contact={composeFor} onClose={() => setComposeFor(null)} onSent={() => void invalidateStore()} />
      )}
    </div>
  );
}

function AddContactModal({
  bins,
  onClose,
  onAdded,
}: {
  bins: Bin[];
  onClose: () => void;
  onAdded: () => void;
}) {
  const { session } = useAuth();
  const [form, setForm] = useState({
    first_name: "",
    last_name: "",
    email: "",
    company: "",
    title: "",
    city: "",
    bin_id: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function set<K extends keyof typeof form>(key: K, value: string) {
    setForm({ ...form, [key]: value });
  }

  async function save() {
    if (!session) return;
    if (!form.first_name && !form.last_name && !form.email) {
      setError("Give them at least a name or an email.");
      return;
    }
    setBusy(true);
    const email = form.email.trim().toLowerCase() || null;
    const emailKind = email ? guessEmailType(email) : null;
    const { error: err } = await supabase.from("contacts").insert({
      user_id: session.user.id,
      first_name: form.first_name || null,
      last_name: form.last_name || null,
      email,
      email_work: emailKind === "work" ? email : null,
      email_personal: emailKind === "personal" ? email : null,
      company: form.company || null,
      title: form.title || null,
      city: form.city || null,
      bin_id: form.bin_id || null,
      source: "manual",
      sources: ["manual"],
    });
    setBusy(false);
    if (err) setError(err.message);
    else onAdded();
  }

  return (
    <Modal title="Add contact" onClose={onClose}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="First name">
            <Input value={form.first_name} onChange={(e) => set("first_name", e.target.value)} />
          </Field>
          <Field label="Last name">
            <Input value={form.last_name} onChange={(e) => set("last_name", e.target.value)} />
          </Field>
        </div>
        <Field label="Email">
          <Input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Company">
            <Input value={form.company} onChange={(e) => set("company", e.target.value)} />
          </Field>
          <Field label="Title">
            <Input value={form.title} onChange={(e) => set("title", e.target.value)} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="City">
            <Input value={form.city} onChange={(e) => set("city", e.target.value)} />
          </Field>
          <Field label="Bin">
            <Select value={form.bin_id} onChange={(e) => set("bin_id", e.target.value)}>
              <option value="">No bin</option>
              {bins.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void save()} busy={busy}>
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
}
