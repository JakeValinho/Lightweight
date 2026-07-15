import { useRef, useState } from "react";
import Papa from "papaparse";
import { Upload } from "lucide-react";
import { supabase } from "../lib/supabase";
import { CONTACT_FIELDS, guessMapping, type ColumnTarget } from "../lib/csv";
import { guessEmailType } from "../lib/people";
import type { Bin } from "../lib/types";
import { useAuth } from "../hooks/useAuth";
import { Button, Field, Modal, Select } from "./ui";

type Row = Record<string, string>;

export default function CsvImportModal({
  bins,
  onClose,
  onImported,
}: {
  bins: Bin[];
  onClose: () => void;
  onImported: () => void;
}) {
  const { session } = useAuth();
  const fileRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Record<string, ColumnTarget>>({});
  const [binId, setBinId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ imported: number; skipped: number } | null>(null);

  function handleFile(file: File) {
    setError(null);
    Papa.parse<Row>(file, {
      header: true,
      skipEmptyLines: true,
      complete: (res) => {
        const hdrs = (res.meta.fields ?? []).filter(Boolean);
        if (hdrs.length === 0) {
          setError("Couldn't find a header row in that file.");
          return;
        }
        setHeaders(hdrs);
        setMapping(guessMapping(hdrs));
        setRows(res.data);
      },
      error: (err) => setError(err.message),
    });
  }

  async function runImport() {
    const userId = session?.user.id;
    if (!userId || rows.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      // Existing emails → skip duplicates
      const { data: existing } = await supabase.from("contacts").select("email");
      const existingEmails = new Set(
        (existing ?? []).map((c) => c.email?.toLowerCase()).filter(Boolean),
      );

      const seen = new Set<string>();
      const toInsert: Record<string, unknown>[] = [];
      let skipped = 0;

      for (const row of rows) {
        const contact: Record<string, unknown> = {
          user_id: userId,
          source: "csv",
          bin_id: binId || null,
          custom: {} as Record<string, string>,
        };
        for (const header of headers) {
          const target = mapping[header];
          const value = (row[header] ?? "").trim();
          if (!target || !value) continue;
          if (target === "custom") {
            (contact.custom as Record<string, string>)[header.trim()] = value;
          } else {
            contact[target] = value;
          }
        }
        const email = (contact.email as string | undefined)?.toLowerCase();
        // If no explicit work/personal column was mapped, bucket the primary by domain
        if (email) {
          const kind = guessEmailType(email);
          if (kind === "work" && !contact.email_work) contact.email_work = email;
          if (kind === "personal" && !contact.email_personal) contact.email_personal = email;
        }
        const hasAnything =
          contact.first_name || contact.last_name || email || contact.company;
        if (!hasAnything) continue;
        if (email && (existingEmails.has(email) || seen.has(email))) {
          skipped++;
          continue;
        }
        if (email) seen.add(email);
        toInsert.push(contact);
      }

      for (let i = 0; i < toInsert.length; i += 500) {
        const { error: insErr } = await supabase
          .from("contacts")
          .insert(toInsert.slice(i, i + 500));
        if (insErr) throw new Error(insErr.message);
      }

      // Register any custom columns as field definitions
      const customKeys = headers.filter((h) => mapping[h] === "custom");
      if (customKeys.length > 0) {
        await supabase.from("field_defs").upsert(
          customKeys.map((h) => ({ user_id: userId, key: h.trim(), label: h.trim() })),
          { onConflict: "user_id,key" },
        );
      }

      setResult({ imported: toInsert.length, skipped });
      onImported();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Import contacts from CSV" onClose={onClose} wide>
      {rows.length === 0 ? (
        <div
          className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed border-slate-300 px-6 py-12 text-center hover:border-blue-500 hover:bg-blue-50/40"
          onClick={() => fileRef.current?.click()}
        >
          <Upload className="h-7 w-7 text-slate-400" />
          <p className="text-sm font-medium text-slate-600">
            Click to choose a .csv file
          </p>
          <p className="text-xs text-slate-400">
            First row must be headers (e.g. a LinkedIn or Google Contacts export)
          </p>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])}
          />
        </div>
      ) : result ? (
        <div className="space-y-4 text-center">
          <p className="text-sm text-slate-700">
            Imported <span className="font-semibold text-emerald-600">{result.imported}</span>{" "}
            contacts{result.skipped > 0 && <> · skipped {result.skipped} duplicates</>}.
          </p>
          <Button onClick={onClose}>Done</Button>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            {rows.length} rows found. Map each column to a contact field — or keep it as a{" "}
            <span className="font-medium">custom category</span>.
          </p>

          <div className="max-h-72 overflow-y-auto rounded-md border border-slate-200">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2">CSV column</th>
                  <th className="px-3 py-2">Example</th>
                  <th className="px-3 py-2 w-48">Maps to</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {headers.map((h) => (
                  <tr key={h}>
                    <td className="px-3 py-1.5 font-medium text-slate-700">{h}</td>
                    <td className="max-w-40 truncate px-3 py-1.5 text-slate-400">
                      {rows[0]?.[h] ?? ""}
                    </td>
                    <td className="px-3 py-1.5">
                      <Select
                        value={mapping[h] ?? ""}
                        onChange={(e) =>
                          setMapping({ ...mapping, [h]: e.target.value as ColumnTarget })
                        }
                      >
                        <option value="">— skip —</option>
                        {CONTACT_FIELDS.map((f) => (
                          <option key={f.key} value={f.key}>
                            {f.label}
                          </option>
                        ))}
                        <option value="custom">Custom category</option>
                      </Select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Field label="Put everyone in a bin (optional)">
            <Select value={binId} onChange={(e) => setBinId(e.target.value)}>
              <option value="">No bin</option>
              {bins.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>

          {error && <p className="text-sm text-red-600">{error}</p>}

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRows([])}>
              Choose another file
            </Button>
            <Button onClick={() => void runImport()} busy={busy}>
              Import {rows.length} rows
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}
