import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { supabase } from "../lib/supabase";
import { fetchCandidates, formatCandidate, normalizeCityKey } from "../lib/geocode";
import type { CityLocation, Contact, GeoCandidate } from "../lib/types";
import { Badge, Button, Input, Modal, Select } from "./ui";

interface CityRow {
  key: string;
  display: string; // as typed on contacts
  count: number;
  loc: CityLocation | null;
}

export default function ManageLocationsModal({
  userId,
  contacts,
  locations,
  onClose,
  onUpdated,
}: {
  userId: string;
  contacts: Contact[];
  locations: Map<string, CityLocation>;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const [searchKey, setSearchKey] = useState<string | null>(null); // row with search open
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<GeoCandidate[] | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const rows = useMemo<CityRow[]>(() => {
    const byKey = new Map<string, CityRow>();
    for (const c of contacts) {
      if (!c.city) continue;
      const key = normalizeCityKey(c.city);
      if (!key) continue;
      let row = byKey.get(key);
      if (!row) {
        row = { key, display: c.city.trim(), count: 0, loc: locations.get(key) ?? null };
        byKey.set(key, row);
      }
      row.count++;
    }
    return [...byKey.values()].sort((a, b) => {
      // unmatched first, then by contact count
      const aBad = !a.loc || a.loc.status === "not_found" || a.loc.latitude == null;
      const bBad = !b.loc || b.loc.status === "not_found" || b.loc.latitude == null;
      if (aBad !== bBad) return aBad ? -1 : 1;
      return b.count - a.count;
    });
  }, [contacts, locations]);

  async function apply(row: CityRow, cand: GeoCandidate | null) {
    setBusyKey(row.key);
    setError(null);
    // Keep the union of prior + newly-searched candidates so options accumulate
    const prior = row.loc?.candidates ?? [];
    const merged = [...prior];
    for (const r of results ?? []) {
      if (!merged.some((m) => m.latitude === r.latitude && m.longitude === r.longitude)) {
        merged.push(r);
      }
    }
    const { error: err } = await supabase.from("city_locations").upsert(
      {
        user_id: userId,
        city: row.key,
        resolved_name: cand ? formatCandidate(cand) : (row.loc?.resolved_name ?? null),
        latitude: cand?.latitude ?? row.loc?.latitude ?? null,
        longitude: cand?.longitude ?? row.loc?.longitude ?? null,
        country: cand?.country ?? row.loc?.country ?? null,
        admin1: cand?.admin1 ?? row.loc?.admin1 ?? null,
        population: cand?.population ?? row.loc?.population ?? null,
        timezone: cand?.timezone ?? row.loc?.timezone ?? null,
        status: cand ? "manual" : "not_found",
        candidates: merged.slice(0, 8),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "user_id,city" },
    );
    setBusyKey(null);
    if (err) {
      setError(err.message);
      return;
    }
    setSearchKey(null);
    setResults(null);
    setQuery("");
    onUpdated();
  }

  async function runSearch() {
    if (!query.trim()) return;
    setError(null);
    try {
      setResults(await fetchCandidates(query.trim()));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Search failed");
    }
  }

  function candidateIndexFor(row: CityRow): string {
    if (!row.loc || row.loc.latitude == null) return "none";
    const i = (row.loc.candidates ?? []).findIndex(
      (c) => c.latitude === row.loc!.latitude && c.longitude === row.loc!.longitude,
    );
    return i >= 0 ? String(i) : "current";
  }

  return (
    <Modal title="Manage locations" onClose={onClose} wide>
      <p className="mb-3 text-sm text-slate-600">
        Each distinct city on your contacts is matched to a place once (biggest city wins
        when names are ambiguous — hints like a country or “Vancouver, WA” override that).
        Re-point anything that matched wrong.
      </p>

      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-400">
          None of your contacts have a city yet.
        </p>
      ) : (
        <div className="max-h-96 overflow-y-auto rounded-md border border-slate-200">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2">City on contacts</th>
                <th className="w-16 px-3 py-2">People</th>
                <th className="px-3 py-2">Matched to</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row) => {
                const unmatched =
                  !row.loc || row.loc.status === "not_found" || row.loc.latitude == null;
                const candidates = row.loc?.candidates ?? [];
                return (
                  <tr key={row.key} className={unmatched ? "bg-amber-50/50" : undefined}>
                    <td className="px-3 py-2 align-top">
                      <div className="font-medium text-slate-700">{row.display}</div>
                      {unmatched && (
                        <Badge color="amber">{row.loc ? "no match found" : "matching…"}</Badge>
                      )}
                      {row.loc?.status === "manual" && <Badge color="blue">manual</Badge>}
                    </td>
                    <td className="px-3 py-2 align-top text-slate-500">{row.count}</td>
                    <td className="px-3 py-2 align-top">
                      {searchKey === row.key ? (
                        <div className="space-y-2">
                          <div className="flex gap-2">
                            <Input
                              autoFocus
                              placeholder="Search a place… e.g. Vancouver Washington"
                              value={query}
                              onChange={(e) => setQuery(e.target.value)}
                              onKeyDown={(e) => e.key === "Enter" && void runSearch()}
                            />
                            <Button variant="secondary" onClick={() => void runSearch()}>
                              <Search className="h-4 w-4" />
                            </Button>
                          </div>
                          {results && results.length === 0 && (
                            <p className="text-xs text-slate-400">No places found.</p>
                          )}
                          {results && results.length > 0 && (
                            <ul className="space-y-1">
                              {results.map((r, i) => (
                                <li key={i}>
                                  <button
                                    className="text-left text-sm text-blue-700 hover:underline disabled:text-slate-400"
                                    disabled={busyKey === row.key}
                                    onClick={() => void apply(row, r)}
                                  >
                                    {formatCandidate(r)}
                                    {r.population && (
                                      <span className="text-xs text-slate-400">
                                        {" "}
                                        · pop {r.population.toLocaleString()}
                                      </span>
                                    )}
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                          <button
                            className="text-xs text-slate-400 hover:text-slate-600"
                            onClick={() => {
                              setSearchKey(null);
                              setResults(null);
                              setQuery("");
                            }}
                          >
                            cancel
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {candidates.length > 0 ? (
                            <Select
                              value={candidateIndexFor(row)}
                              disabled={busyKey === row.key}
                              onChange={(e) => {
                                const v = e.target.value;
                                if (v === "hide") void apply(row, null);
                                else if (v !== "current" && v !== "none") {
                                  void apply(row, candidates[Number(v)]);
                                }
                              }}
                            >
                              {candidateIndexFor(row) === "current" && row.loc?.resolved_name && (
                                <option value="current">{row.loc.resolved_name}</option>
                              )}
                              {candidateIndexFor(row) === "none" && (
                                <option value="none">— pick a place —</option>
                              )}
                              {candidates.map((c, i) => (
                                <option key={i} value={String(i)}>
                                  {formatCandidate(c)}
                                  {c.population ? ` (pop ${c.population.toLocaleString()})` : ""}
                                </option>
                              ))}
                              <option value="hide">Hide from map</option>
                            </Select>
                          ) : (
                            row.loc?.resolved_name && (
                              <div className="text-slate-600">{row.loc.resolved_name}</div>
                            )
                          )}
                          <button
                            className="text-xs font-medium text-blue-700 hover:underline"
                            onClick={() => {
                              setSearchKey(row.key);
                              setQuery(row.display);
                              setResults(null);
                            }}
                          >
                            search for a different match
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

      <div className="mt-4 flex justify-end">
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      </div>
    </Modal>
  );
}
