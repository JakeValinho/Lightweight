import { useMemo, useState } from "react";
import { Anchor, Pencil, Plus, Trash2, UserPlus, Wand2 } from "lucide-react";
import { invalidateStore, useStore } from "../lib/store";
import { supabase } from "../lib/supabase";
import { contactName, type AnchorField, type Bin, type Contact, type Group } from "../lib/types";
import { useAuth } from "../hooks/useAuth";
import { Badge, Button, Card, EmptyState, Field, Input, Modal, PageHeader, Select, Spinner, Textarea } from "../components/ui";

export default function BinsGroups() {
  const { session } = useAuth();
  const { bins, groups, contacts, memberships, loaded } = useStore();
  const [editBin, setEditBin] = useState<Bin | "new" | null>(null);
  const [addTo, setAddTo] = useState<Bin | null>(null);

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
    await invalidateStore();
  }

  async function addGroup(binId: string, name: string) {
    if (!name.trim() || !session) return;
    await supabase.from("groups").insert({
      user_id: session.user.id,
      bin_id: binId,
      name: name.trim(),
    });
    await invalidateStore();
  }

  async function deleteGroup(g: Group) {
    if (!confirm(`Delete group "${g.name}"? Contacts stay; the tag is removed.`)) return;
    await supabase.from("groups").delete().eq("id", g.id);
    await invalidateStore();
  }

  /** Pull unbinned contacts matching the bin's anchor into the bin. */
  async function applyAnchor(bin: Bin) {
    if (!bin.anchor_field || !bin.anchor) return;
    const val = bin.anchor.trim().toLowerCase();
    const matching = contacts.filter(
      (c) => ((c[bin.anchor_field!] ?? "") as string).trim().toLowerCase() === val,
    );
    const unclaimed = matching.filter((c) => !c.bin_id).length;
    if (unclaimed === 0) {
      alert(
        `No unbinned contacts have ${bin.anchor_field} “${bin.anchor}” — ` +
          `${matching.length} matching contact${matching.length === 1 ? " is" : "s are"} already in a bin.`,
      );
      return;
    }
    if (
      !confirm(
        `Move ${unclaimed} unbinned contact${unclaimed === 1 ? "" : "s"} with ` +
          `${bin.anchor_field} “${bin.anchor}” into “${bin.name}”?`,
      )
    )
      return;
    await supabase
      .from("contacts")
      .update({ bin_id: bin.id })
      .ilike(bin.anchor_field, bin.anchor.trim())
      .is("bin_id", null);
    await invalidateStore();
  }

  if (!loaded) return <Spinner label="Loading…" />;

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
              onAddPeople={() => setAddTo(bin)}
              onApplyAnchor={() => void applyAnchor(bin)}
            />
          ))}
        </div>
      )}

      {editBin && (
        <BinModal
          bin={editBin === "new" ? null : editBin}
          contacts={contacts}
          onClose={() => setEditBin(null)}
          onSaved={() => {
            setEditBin(null);
            void invalidateStore();
          }}
        />
      )}
      {addTo && (
        <AddPeopleModal
          bin={addTo}
          groups={groups.filter((g) => g.bin_id === addTo.id)}
          contacts={contacts}
          onClose={() => setAddTo(null)}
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
  onAddPeople,
  onApplyAnchor,
}: {
  bin: Bin;
  count: number;
  groups: Group[];
  groupCounts: Map<string, number>;
  onEdit: () => void;
  onDelete: () => void;
  onAddGroup: (name: string) => void;
  onDeleteGroup: (g: Group) => void;
  onAddPeople: () => void;
  onApplyAnchor: () => void;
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
            className="rounded p-1 text-slate-400 hover:bg-blue-50 hover:text-blue-700"
            onClick={onAddPeople}
            title="Add people to this bin"
          >
            <UserPlus className="h-3.5 w-3.5" />
          </button>
          {bin.anchor_field && bin.anchor && (
            <button
              className="rounded p-1 text-slate-400 hover:bg-blue-50 hover:text-blue-700"
              onClick={onApplyAnchor}
              title={`Pull in unbinned contacts with ${bin.anchor_field} “${bin.anchor}”`}
            >
              <Wand2 className="h-3.5 w-3.5" />
            </button>
          )}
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
  contacts,
  onClose,
  onSaved,
}: {
  bin: Bin | null;
  contacts: Contact[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { session } = useAuth();
  const [name, setName] = useState(bin?.name ?? "");
  const [anchorField, setAnchorField] = useState<AnchorField | "">(bin?.anchor_field ?? "");
  const [anchor, setAnchor] = useState(bin?.anchor ?? "");
  const [description, setDescription] = useState(bin?.description ?? "");
  const [assign, setAssign] = useState(!bin); // default on for new bins
  const [moveBinned, setMoveBinned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // live preview of who the anchor would claim
  const matches = useMemo(() => {
    if (!anchorField || !anchor.trim()) return null;
    const val = anchor.trim().toLowerCase();
    const all = contacts.filter(
      (c) => ((c[anchorField] ?? "") as string).trim().toLowerCase() === val,
    );
    return {
      unbinned: all.filter((c) => !c.bin_id).length,
      elsewhere: all.filter((c) => c.bin_id && c.bin_id !== bin?.id).length,
      here: all.filter((c) => c.bin_id === bin?.id).length,
    };
  }, [contacts, anchorField, anchor, bin]);

  async function save() {
    if (!name.trim() || !session) {
      setError("Name is required.");
      return;
    }
    if (anchorField && !anchor.trim()) {
      setError("Give the anchor a value (e.g. Vancouver), or set the field to “none”.");
      return;
    }
    setBusy(true);
    setError(null);
    const payload = {
      name: name.trim(),
      anchor: anchorField ? anchor.trim() : anchor.trim() || null,
      anchor_field: anchorField || null,
      description: description.trim() || null,
    };
    let binId = bin?.id;
    if (bin) {
      const { error: err } = await supabase.from("bins").update(payload).eq("id", bin.id);
      if (err) {
        setBusy(false);
        setError(err.message);
        return;
      }
    } else {
      const { data, error: err } = await supabase
        .from("bins")
        .insert({ ...payload, user_id: session.user.id })
        .select("id")
        .single();
      if (err || !data) {
        setBusy(false);
        setError(err?.message ?? "Failed to create bin");
        return;
      }
      binId = data.id as string;
    }

    // auto-claim matching contacts (server-side match — no huge id lists)
    if (assign && anchorField && anchor.trim() && binId) {
      const base = supabase
        .from("contacts")
        .update({ bin_id: binId })
        .ilike(anchorField, anchor.trim());
      const { error: aErr } = moveBinned
        ? await base.or(`bin_id.is.null,bin_id.neq.${binId}`)
        : await base.is("bin_id", null);
      if (aErr) {
        setBusy(false);
        setError(`Bin saved, but auto-assign failed: ${aErr.message}`);
        return;
      }
    }
    setBusy(false);
    onSaved();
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
        <Field
          label="Anchor"
          hint="The thing everyone in this bin has in common — matching contacts can be pulled in automatically."
        >
          <div className="flex gap-2">
            <Select
              className="w-36"
              value={anchorField}
              onChange={(e) => setAnchorField(e.target.value as AnchorField | "")}
            >
              <option value="">(none)</option>
              <option value="city">City</option>
              <option value="company">Company</option>
              <option value="country">Country</option>
              <option value="title">Title</option>
            </Select>
            <Input
              className="flex-1"
              placeholder='e.g. "Vancouver"'
              value={anchor}
              onChange={(e) => setAnchor(e.target.value)}
            />
          </div>
        </Field>

        {matches && (
          <div className="space-y-1.5 rounded-md border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">
            <p>
              Matches <span className="font-semibold">{matches.unbinned}</span> unbinned contact
              {matches.unbinned === 1 ? "" : "s"}
              {matches.elsewhere > 0 && <> · {matches.elsewhere} in other bins</>}
              {matches.here > 0 && <> · {matches.here} already here</>}.
            </p>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                className="h-4 w-4 accent-blue-600"
                checked={assign}
                onChange={(e) => setAssign(e.target.checked)}
              />
              Assign matching unbinned contacts to this bin on save
            </label>
            {matches.elsewhere > 0 && (
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-blue-600"
                  disabled={!assign}
                  checked={assign && moveBinned}
                  onChange={(e) => setMoveBinned(e.target.checked)}
                />
                Also move the {matches.elsewhere} from other bins (drops their old group tags)
              </label>
            )}
          </div>
        )}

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

/* Add existing contacts to a bin (and optionally tag them with one of the
   bin's groups). Setting the bin happens first so the group insert passes
   the same-bin rule. */
function AddPeopleModal({
  bin,
  groups,
  contacts,
  onClose,
}: {
  bin: Bin;
  groups: Group[];
  contacts: Contact[];
  onClose: () => void;
}) {
  const { session } = useAuth();
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [groupId, setGroupId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const candidates = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return contacts
      .filter((c) => {
        // hide people already in the bin — unless a group tag is being added too
        if (!groupId && c.bin_id === bin.id) return false;
        if (!needle) return true;
        return [c.first_name, c.last_name, c.email, c.company, c.city]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(needle);
      })
      .slice(0, 200);
  }, [contacts, search, bin.id, groupId]);

  function toggle(id: string) {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  }

  async function add() {
    if (picked.size === 0 || !session) return;
    setBusy(true);
    setError(null);
    try {
      const ids = [...picked];
      // move into the bin first (the DB enforces group ⊂ bin)
      const toMove = ids.filter((id) => contacts.find((c) => c.id === id)?.bin_id !== bin.id);
      for (let i = 0; i < toMove.length; i += 200) {
        const { error: mErr } = await supabase
          .from("contacts")
          .update({ bin_id: bin.id })
          .in("id", toMove.slice(i, i + 200));
        if (mErr) throw new Error(mErr.message);
      }
      if (groupId) {
        const rows = ids.map((id) => ({
          contact_id: id,
          group_id: groupId,
          user_id: session.user.id,
        }));
        const { error: gErr } = await supabase
          .from("contact_groups")
          .upsert(rows, { onConflict: "contact_id,group_id", ignoreDuplicates: true });
        if (gErr) throw new Error(gErr.message);
      }
      await invalidateStore();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to add people");
      setBusy(false);
    }
  }

  return (
    <Modal title={`Add people to “${bin.name}”`} onClose={onClose} wide>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            className="w-64"
            placeholder="Search contacts…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {groups.length > 0 && (
            <Select className="w-52" value={groupId} onChange={(e) => setGroupId(e.target.value)}>
              <option value="">No group tag</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  also tag: {g.name}
                </option>
              ))}
            </Select>
          )}
          <span className="text-xs text-slate-400">
            {groupId
              ? "Showing everyone — people already in the bin just get the group tag."
              : "People already in this bin are hidden."}
          </span>
        </div>

        <div className="max-h-72 overflow-y-auto rounded-md border border-slate-200">
          <ul className="divide-y divide-slate-100">
            {candidates.map((c) => (
              <li
                key={c.id}
                className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-blue-50/50"
                onClick={() => toggle(c.id)}
              >
                <input
                  type="checkbox"
                  readOnly
                  checked={picked.has(c.id)}
                  className="h-[18px] w-[18px] cursor-pointer accent-blue-600"
                />
                <div className="min-w-0 flex-1">
                  <span className="text-sm font-medium text-slate-700">{contactName(c)}</span>
                  <span className="ml-2 text-xs text-slate-400">
                    {[c.company, c.city].filter(Boolean).join(" · ")}
                  </span>
                </div>
                {c.bin_id && c.bin_id !== bin.id && (
                  <Badge color="amber">moves from another bin</Badge>
                )}
                {c.bin_id === bin.id && <Badge>already in bin</Badge>}
              </li>
            ))}
            {candidates.length === 0 && (
              <li className="px-3 py-6 text-center text-sm text-slate-400">No matches.</li>
            )}
          </ul>
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void add()} busy={busy} disabled={picked.size === 0}>
            <UserPlus className="h-4 w-4" /> Add {picked.size || ""}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
