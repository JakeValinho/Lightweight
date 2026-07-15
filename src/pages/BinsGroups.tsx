import { useEffect, useMemo, useState } from "react";
import { Anchor, Pencil, Plus, Trash2 } from "lucide-react";
import { supabase } from "../lib/supabase";
import type { Bin, Contact, ContactGroup, Group } from "../lib/types";
import { useAuth } from "../hooks/useAuth";
import { Badge, Button, Card, EmptyState, Field, Input, Modal, PageHeader, Spinner, Textarea } from "../components/ui";

export default function BinsGroups() {
  const { session } = useAuth();
  const [bins, setBins] = useState<Bin[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [contacts, setContacts] = useState<Pick<Contact, "id" | "bin_id">[]>([]);
  const [memberships, setMemberships] = useState<ContactGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [editBin, setEditBin] = useState<Bin | "new" | null>(null);

  async function load() {
    const [b, g, c, m] = await Promise.all([
      supabase.from("bins").select("*").order("created_at"),
      supabase.from("groups").select("*").order("created_at"),
      supabase.from("contacts").select("id, bin_id"),
      supabase.from("contact_groups").select("*"),
    ]);
    setBins((b.data as Bin[]) ?? []);
    setGroups((g.data as Group[]) ?? []);
    setContacts((c.data as Pick<Contact, "id" | "bin_id">[]) ?? []);
    setMemberships((m.data as ContactGroup[]) ?? []);
    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, []);

  const binCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of contacts) {
      if (c.bin_id) map.set(c.bin_id, (map.get(c.bin_id) ?? 0) + 1);
    }
    return map;
  }, [contacts]);

  const groupCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const m of memberships) map.set(m.group_id, (map.get(m.group_id) ?? 0) + 1);
    return map;
  }, [memberships]);

  async function deleteBin(bin: Bin) {
    if (
      !confirm(
        `Delete bin "${bin.name}"? Its groups are deleted too; contacts stay but lose the bin.`,
      )
    )
      return;
    await supabase.from("bins").delete().eq("id", bin.id);
    await load();
  }

  async function addGroup(binId: string, name: string) {
    if (!name.trim() || !session) return;
    await supabase.from("groups").insert({
      user_id: session.user.id,
      bin_id: binId,
      name: name.trim(),
    });
    await load();
  }

  async function deleteGroup(g: Group) {
    if (!confirm(`Delete group "${g.name}"? Contacts stay; the tag is removed.`)) return;
    await supabase.from("groups").delete().eq("id", g.id);
    await load();
  }

  if (loading) return <Spinner label="Loading…" />;

  const unbinned = contacts.filter((c) => !c.bin_id).length;

  return (
    <div>
      <PageHeader
        title="Bins & Groups"
        subtitle="Bins are exclusive buckets with an anchor (e.g. “People in Vancouver”). Groups are free-form tags inside a bin."
        actions={
          <Button onClick={() => setEditBin("new")}>
            <Plus className="h-4 w-4" /> New bin
          </Button>
        }
      />

      {unbinned > 0 && (
        <p className="mb-4 text-sm text-slate-500">
          {unbinned} contact{unbinned === 1 ? "" : "s"} not in any bin yet — assign them from
          the Contacts page.
        </p>
      )}

      {bins.length === 0 ? (
        <EmptyState
          title="No bins yet"
          hint='Create your first bin, e.g. "People in Vancouver" anchored on Vancouver, or "Recruiting targets".'
          action={
            <Button onClick={() => setEditBin("new")}>
              <Plus className="h-4 w-4" /> New bin
            </Button>
          }
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {bins.map((bin) => (
            <BinCard
              key={bin.id}
              bin={bin}
              count={binCounts.get(bin.id) ?? 0}
              groups={groups.filter((g) => g.bin_id === bin.id)}
              groupCounts={groupCounts}
              onEdit={() => setEditBin(bin)}
              onDelete={() => void deleteBin(bin)}
              onAddGroup={(name) => void addGroup(bin.id, name)}
              onDeleteGroup={(g) => void deleteGroup(g)}
            />
          ))}
        </div>
      )}

      {editBin && (
        <BinModal
          bin={editBin === "new" ? null : editBin}
          onClose={() => setEditBin(null)}
          onSaved={() => {
            setEditBin(null);
            void load();
          }}
        />
      )}
    </div>
  );
}

function BinCard({
  bin,
  count,
  groups,
  groupCounts,
  onEdit,
  onDelete,
  onAddGroup,
  onDeleteGroup,
}: {
  bin: Bin;
  count: number;
  groups: Group[];
  groupCounts: Map<string, number>;
  onEdit: () => void;
  onDelete: () => void;
  onAddGroup: (name: string) => void;
  onDeleteGroup: (g: Group) => void;
}) {
  const [newGroup, setNewGroup] = useState("");

  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold text-slate-800">{bin.name}</h3>
          {bin.anchor && (
            <div className="mt-0.5 inline-flex items-center gap-1 text-xs text-blue-700">
              <Anchor className="h-3 w-3" /> {bin.anchor}
            </div>
          )}
          {bin.description && <p className="mt-1 text-xs text-slate-400">{bin.description}</p>}
        </div>
        <div className="flex items-center gap-1">
          <Badge color="blue">{count} people</Badge>
          <button
            className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
            onClick={onEdit}
            title="Edit bin"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
          <button
            className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
            onClick={onDelete}
            title="Delete bin"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="mt-3 border-t border-slate-100 pt-3">
        <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
          Groups
        </div>
        <div className="flex flex-wrap gap-1.5">
          {groups.map((g) => (
            <span
              key={g.id}
              className="group inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700"
            >
              {g.name}
              <span className="text-slate-400">{groupCounts.get(g.id) ?? 0}</span>
              <button
                className="hidden text-slate-400 hover:text-red-600 group-hover:inline"
                onClick={() => onDeleteGroup(g)}
                title="Delete group"
              >
                ×
              </button>
            </span>
          ))}
          {groups.length === 0 && (
            <span className="text-xs text-slate-400">
              None yet — e.g. Analysts, Associates, VPs
            </span>
          )}
        </div>
        <div className="mt-2 flex gap-2">
          <Input
            placeholder="Add group…"
            value={newGroup}
            onChange={(e) => setNewGroup(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && newGroup.trim()) {
                onAddGroup(newGroup);
                setNewGroup("");
              }
            }}
          />
          <Button
            variant="secondary"
            onClick={() => {
              if (newGroup.trim()) {
                onAddGroup(newGroup);
                setNewGroup("");
              }
            }}
          >
            <Plus className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </Card>
  );
}

function BinModal({
  bin,
  onClose,
  onSaved,
}: {
  bin: Bin | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { session } = useAuth();
  const [name, setName] = useState(bin?.name ?? "");
  const [anchor, setAnchor] = useState(bin?.anchor ?? "");
  const [description, setDescription] = useState(bin?.description ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!name.trim() || !session) {
      setError("Name is required.");
      return;
    }
    setBusy(true);
    const payload = {
      name: name.trim(),
      anchor: anchor.trim() || null,
      description: description.trim() || null,
    };
    const { error: err } = bin
      ? await supabase.from("bins").update(payload).eq("id", bin.id)
      : await supabase.from("bins").insert({ ...payload, user_id: session.user.id });
    setBusy(false);
    if (err) setError(err.message);
    else onSaved();
  }

  return (
    <Modal title={bin ? "Edit bin" : "New bin"} onClose={onClose}>
      <div className="space-y-3">
        <Field label="Name">
          <Input
            placeholder='e.g. "People in Vancouver"'
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label="Anchor attribute" hint="The thing everyone in this bin has in common.">
          <Input
            placeholder='e.g. "Vancouver"'
            value={anchor}
            onChange={(e) => setAnchor(e.target.value)}
          />
        </Field>
        <Field label="Description (optional)">
          <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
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
