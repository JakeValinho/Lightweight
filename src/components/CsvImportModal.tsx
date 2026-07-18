import { useRef, useState } from "react";
import Papa from "papaparse";
import { FileDown, Upload } from "lucide-react";
import { fetchAll } from "../lib/fetchAll";
import { supabase } from "../lib/supabase";
import {
  CONTACT_FIELDS,
  CSV_PRESETS,
  findHeaderRow,
  guessMapping,
  type ColumnTarget,
  type CsvPreset,
} from "../lib/csv";
import { guessEmailType } from "../lib/people";
import { unionSources, type Bin } from "../lib/types";
import { useAuth } from "../hooks/useAuth";
import { Button, Field, Modal, Select } from "./ui";
import BinPicker from "./BinPicker";

type Row = Record<string, string>;

// Example file: standard columns plus one custom category ("How We Met")
// to show that unmapped columns can become custom categories.
const TEMPLATE_CSV = [
  "First Name,Last Name,Email,Work Email,Personal Email,Phone,Company,Title,City,Country,LinkedIn,Notes,How We Met",
  'Jane,Doe,jane.doe@acme.com,jane.doe@acme.com,janedoe@gmail.com,+1 604 555 0134,Acme Corp,Vice President,Vancouver,Canada,https://linkedin.com/in/janedoe,"Loves skiing, intro\'d me to her team",UBC alumni night',
  "Raj,Patel,raj@summitcap.com,raj@summitcap.com,,+1 416 555 0187,Summit Capital,Analyst,Toronto,Canada,,Referred by Jane,Referral",
].join("\n");

function downloadTemplate() {
  const blob = new Blob([TEMPLATE_CSV], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "lightweight-contacts-template.csv";
  a.click();
  URL.revokeObjectURL(url);
}

/** "https://www.linkedin.com/in/Jane-Doe-123/" → "in/jane-doe-123" */
function normalizeLinkedin(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = url.toLowerCase().match(/linkedin\.com\/(in|pub)\/([^/?#]+)/);
  if (m) return `${m[1]}/${m[2].replace(/\/+$/, "")}`;
  const trimmed = url.trim().toLowerCase().replace(/\/+$/, "");
  return trimmed || null;
}

interface ExistingContact {
  id: string;
  email: string | null;
  first_name: string | null;
  last_name: string | null;
  linkedin_url: string | null;
  title: string | null;
  company: string | null;
  sources: string[] | null;
}

export default function CsvImportModal({
  bins,
  preset = CSV_PRESETS.csv,
  onClose,
  onImported,
}: {
  bins: Bin[];
  preset?: CsvPreset;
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
  const [result, setResult] = useState<{
    imported: number;
    updated: number;
    skipped: number;
  } | null>(null);

  function handleFile(file: File) {
    setError(null);
    // Parsed without assuming row 1 is the header — LinkedIn's Connections.csv
    // opens with a "Notes:" preamble, so the real header row is detected.
    Papa.parse<string[]>(file, {
      skipEmptyLines: "greedy",
      complete: (res) => {
        const all = res.data.filter((r) => r.some((c) => c.trim() !== ""));
        const headerIdx = findHeaderRow(all);
        const headerCells = all[headerIdx] ?? [];
        const hdrs = [...new Set(headerCells.map((h) => h.trim()).filter(Boolean))];
        if (hdrs.length === 0) {
          setError("Couldn't find a header row in that file.");
          return;
        }
        const dataRows: Row[] = all.slice(headerIdx + 1).map((cells) => {
          const row: Row = {};
          headerCells.forEach((h, i) => {
            const key = h.trim();
            if (key && !(key in row)) row[key] = cells[i] ?? "";
          });
          return row;
        });
        if (dataRows.length === 0) {
          setError("That file has a header row but no data rows.");
          return;
        }
        setHeaders(hdrs);
        setMapping(guessMapping(hdrs, preset.aliases));
        setRows(dataRows);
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
      // Existing contacts — for dedupe, and (LinkedIn) in-place updates.
      // Paged fetch: a single select caps at 1000 rows, which would make
      // re-imports duplicate everyone past the first thousand.
      const existing = await fetchAll<ExistingContact>(
        "contacts",
        "id, email, first_name, last_name, linkedin_url, title, company, sources",
      );
      const existingEmails = new Set(
        existing.map((c) => c.email?.toLowerCase()).filter(Boolean),
      );

      // Match indexes for update mode: LinkedIn URL → email → unambiguous name
      const byEmail = new Map<string, ExistingContact>();
      const byLinkedin = new Map<string, ExistingContact>();
      const byName = new Map<string, ExistingContact>();
      const nameCounts = new Map<string, number>();
      if (preset.updateExisting) {
        for (const c of existing) {
          if (c.email) byEmail.set(c.email.toLowerCase(), c);
          const li = normalizeLinkedin(c.linkedin_url);
          if (li) byLinkedin.set(li, c);
          const nameKey = `${(c.first_name ?? "").trim()} ${(c.last_name ?? "").trim()}`
            .trim()
            .toLowerCase();
          if (nameKey.includes(" ")) {
            nameCounts.set(nameKey, (nameCounts.get(nameKey) ?? 0) + 1);
            byName.set(nameKey, c);
          }
        }
      }

      const seen = new Set<string>();
      const toInsert: Record<string, unknown>[] = [];
      const toUpdate: { id: string; patch: Record<string, unknown> }[] = [];
      let skipped = 0;

      for (const row of rows) {
        const contact: Record<string, unknown> = {
          user_id: userId,
          source: preset.source,
          sources: [preset.source],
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

        // Update mode (LinkedIn): refresh title/company on people we already have
        if (preset.updateExisting) {
          const li = normalizeLinkedin(contact.linkedin_url as string | undefined);
          const nameKey = `${((contact.first_name as string) ?? "").trim()} ${((contact.last_name as string) ?? "").trim()}`
            .trim()
            .toLowerCase();
          const match =
            (li ? byLinkedin.get(li) : undefined) ??
            (email ? byEmail.get(email) : undefined) ??
            (nameKey.includes(" ") && nameCounts.get(nameKey) === 1
              ? byName.get(nameKey)
              : undefined);
          if (match) {
            const patch: Record<string, unknown> = {};
            for (const key of ["title", "company", "linkedin_url"] as const) {
              const next = (contact[key] as string | undefined)?.trim();
              if (next && next !== (match[key] ?? "")) patch[key] = next;
            }
            // fill a missing email if the export happens to include one
            if (email && !match.email && !existingEmails.has(email) && !seen.has(email)) {
              patch.email = email;
              seen.add(email);
            }
            // record that this import contributed info to the record
            const newSources = unionSources(match.sources, preset.source);
            if (newSources.length !== (match.sources ?? []).length) patch.sources = newSources;
            if (Object.keys(patch).length > 0) toUpdate.push({ id: match.id, patch });
            else skipped++;
            continue;
          }
        }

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

      for (const u of toUpdate) {
        const { error: updErr } = await supabase
          .from("contacts")
          .update(u.patch)
          .eq("id", u.id);
        if (updErr) throw new Error(updErr.message);
      }

      // Register any custom columns as field definitions
      const customKeys = headers.filter((h) => mapping[h] === "custom");
      if (customKeys.length > 0) {
        await supabase.from("field_defs").upsert(
          customKeys.map((h) => ({ user_id: userId, key: h.trim(), label: h.trim() })),
          { onConflict: "user_id,key" },
        );
      }

      setResult({ imported: toInsert.length, updated: toUpdate.length, skipped });
      onImported();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={preset.title} onClose={onClose} wide>
      {rows.length === 0 ? (
        <div className="space-y-3">
          {preset.instructions.length > 0 && (
            <div className="rounded-md border border-blue-200 bg-blue-50 p-3">
              <ol className="list-decimal space-y-1 pl-5 text-sm text-blue-900">
                {preset.instructions.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ol>
              {preset.note && <p className="mt-2 text-xs text-blue-800/70">{preset.note}</p>}
            </div>
          )}
          <div
            className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed border-slate-300 px-6 py-12 text-center hover:border-blue-500 hover:bg-blue-50/40"
            onClick={() => fileRef.current?.click()}
          >
            <Upload className="h-7 w-7 text-slate-400" />
            <p className="text-sm font-medium text-slate-600">
              Click to choose a .csv file
            </p>
            <p className="text-xs text-slate-400">
              LinkedIn, Google Contacts and Outlook exports work as-is — the header row is
              found automatically even under preamble text.
            </p>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])}
            />
          </div>
          {preset.id === "csv" && (
            <div className="text-center">
              <button
                className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-700 hover:underline"
                onClick={downloadTemplate}
              >
                <FileDown className="h-4 w-4" /> Download an example template (.csv)
              </button>
              <p className="mt-1 text-xs text-slate-400">
                Shows the expected columns — including work/personal emails and a custom
                category column.
              </p>
            </div>
          )}
        </div>
      ) : result ? (
        <div className="space-y-4 text-center">
          <p className="text-sm text-slate-700">
            Imported <span className="font-semibold text-emerald-600">{result.imported}</span>{" "}
            new
            {result.updated > 0 && (
              <>
                {" "}
                · updated{" "}
                <span className="font-semibold text-blue-700">{result.updated}</span> existing
                (title / company)
              </>
            )}
            {result.skipped > 0 && <> · {result.skipped} unchanged</>}.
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
            <BinPicker bins={bins} value={binId} onChange={setBinId} />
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
