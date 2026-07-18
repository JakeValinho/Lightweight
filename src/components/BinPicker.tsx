import { useState } from "react";
import { invalidateStore } from "../lib/store";
import { supabase } from "../lib/supabase";
import { useAuth } from "../hooks/useAuth";
import type { Bin } from "../lib/types";
import { Button, Input, Select } from "./ui";

/**
 * Bin dropdown with an inline "+ New bin…" flow, so imports can file people
 * into a bin that doesn't exist yet without leaving the modal.
 */
export default function BinPicker({
  bins,
  value,
  onChange,
}: {
  bins: Bin[];
  value: string;
  onChange: (binId: string) => void;
}) {
  const { session } = useAuth();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // bins created here, shown before the shared cache refresh lands
  const [created, setCreated] = useState<Bin[]>([]);

  const all = [...bins, ...created.filter((b) => !bins.some((x) => x.id === b.id))];

  async function create() {
    const n = name.trim();
    if (!n || !session) return;
    setBusy(true);
    setError(null);
    const { data, error: err } = await supabase
      .from("bins")
      .insert({ user_id: session.user.id, name: n })
      .select("*")
      .single();
    setBusy(false);
    if (err || !data) {
      setError(err?.message ?? "Failed to create bin");
      return;
    }
    const bin = data as Bin;
    setCreated((prev) => [...prev, bin]);
    onChange(bin.id);
    setCreating(false);
    setName("");
    void invalidateStore();
  }

  if (creating) {
    return (
      <div className="space-y-1">
        <div className="flex gap-2">
          <Input
            autoFocus
            className="flex-1"
            placeholder="New bin name…"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void create();
              }
              if (e.key === "Escape") setCreating(false);
            }}
          />
          <Button onClick={() => void create()} busy={busy} disabled={!name.trim()}>
            Create
          </Button>
          <Button variant="secondary" onClick={() => setCreating(false)}>
            Cancel
          </Button>
        </div>
        {error && <p className="text-xs text-red-600">{error}</p>}
      </div>
    );
  }

  return (
    <Select
      value={value}
      onChange={(e) => {
        if (e.target.value === "__new__") setCreating(true);
        else onChange(e.target.value);
      }}
    >
      <option value="">No bin</option>
      {all.map((b) => (
        <option key={b.id} value={b.id}>
          {b.name}
        </option>
      ))}
      <option value="__new__">+ New bin…</option>
    </Select>
  );
}
