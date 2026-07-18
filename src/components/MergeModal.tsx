import { useMemo, useState } from "react";
import { GitMerge } from "lucide-react";
import { detectClusters, executeMerge, type MergeCluster } from "../lib/merge";
import { contactName, type Bin, type Contact } from "../lib/types";
import { relTime } from "../lib/time";
import { Badge, Button, Card, Modal } from "./ui";

export default function MergeModal({
  contacts,
  bins,
  onClose,
  onMerged,
}: {
  contacts: Contact[];
  bins: Bin[];
  onClose: () => void;
  onMerged: () => void;
}) {
  const detected = useMemo(() => detectClusters(contacts), [contacts]);
  const [clusters, setClusters] = useState<MergeCluster[]>(detected.clusters);
  // resolutions[clusterIdx][conflictKey] = chosen value
  const [resolutions, setResolutions] = useState<Record<number, Record<string, string>>>({});
  const [busy, setBusy] = useState<"all" | number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mergedCount, setMergedCount] = useState(0);

  const binName = (id: string) => bins.find((b) => b.id === id)?.name ?? "(unknown bin)";

  // heuristic (soft) matches never auto-merge — a human confirms each one
  const clean = clusters.filter((c) => c.conflicts.length === 0 && !c.soft);

  function choose(clusterIdx: number, key: string, value: string) {
    setResolutions((r) => ({
      ...r,
      [clusterIdx]: { ...(r[clusterIdx] ?? {}), [key]: value },
    }));
  }

  function isResolved(cluster: MergeCluster, idx: number): boolean {
    const r = resolutions[idx] ?? {};
    return cluster.conflicts.every((c) => r[c.key] !== undefined);
  }

  async function mergeOne(cluster: MergeCluster, idx: number) {
    setBusy(idx);
    setError(null);
    try {
      await executeMerge(cluster, resolutions[idx] ?? {});
      setClusters((cs) => cs.filter((c) => c !== cluster));
      setMergedCount((n) => n + 1);
      onMerged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Merge failed");
    } finally {
      setBusy(null);
    }
  }

  async function mergeAllClean() {
    setBusy("all");
    setError(null);
    try {
      for (const cluster of clean) {
        await executeMerge(cluster, {});
        setMergedCount((n) => n + 1);
      }
      setClusters((cs) => cs.filter((c) => !clean.includes(c)));
      onMerged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Merge failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal title="Merge duplicates" onClose={onClose} wide>
      {clusters.length === 0 ? (
        <div className="space-y-3 py-6 text-center">
          <GitMerge className="mx-auto h-7 w-7 text-slate-300" />
          <p className="text-sm text-slate-500">
            {mergedCount > 0
              ? `All done — merged ${mergedCount} duplicate ${mergedCount === 1 ? "set" : "sets"}.`
              : "No duplicates found (matched by email, LinkedIn profile, name, and similar-email patterns)."}
          </p>
          {detected.sameNameSkipped > 0 && (
            <p className="text-xs text-slate-400">
              {detected.sameNameSkipped} same-name pair
              {detected.sameNameSkipped === 1 ? "" : "s"} left alone — different company,
              LinkedIn profile, or email domain says they're different people.
            </p>
          )}
          <Button onClick={onClose}>Close</Button>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Found {clusters.length} duplicate {clusters.length === 1 ? "set" : "sets"}. Group
            tags, campaign spots and email history all carry over to the merged contact.
          </p>
          {detected.sameNameSkipped > 0 && (
            <p className="text-xs text-slate-400">
              {detected.sameNameSkipped} same-name pair
              {detected.sameNameSkipped === 1 ? "" : "s"} left alone — different company,
              LinkedIn profile, or email domain says they're different people.
            </p>
          )}

          {clean.length > 0 && (
            <div className="flex items-center justify-between rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2">
              <span className="text-sm text-emerald-800">
                {clean.length} {clean.length === 1 ? "set has" : "sets have"} nothing
                conflicting (work + personal email pairs are sorted automatically).
              </span>
              <Button onClick={() => void mergeAllClean()} busy={busy === "all"}>
                <GitMerge className="h-4 w-4" /> Auto-merge {clean.length}
              </Button>
            </div>
          )}

          <div className="max-h-96 space-y-3 overflow-y-auto pr-1">
            {clusters.map((cluster, idx) => (
              <Card key={cluster.primary.id} className="p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="text-sm font-semibold text-slate-800">
                    {contactName(cluster.primary)}
                    <span className="ml-2 font-normal text-slate-400">
                      {cluster.duplicates.length + 1} records
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {cluster.soft && <Badge color="blue">heuristic match</Badge>}
                    {cluster.conflicts.length === 0 ? (
                      <Badge color="green">no conflicts</Badge>
                    ) : (
                      <Badge color="amber">
                        {cluster.conflicts.length} conflict
                        {cluster.conflicts.length === 1 ? "" : "s"}
                      </Badge>
                    )}
                  </div>
                </div>

                {cluster.reasons.length > 0 && (
                  <p className="mb-2 text-xs text-slate-400">
                    Matched by: {cluster.reasons.join(" · ")}
                    {cluster.soft && " — confirm before merging"}
                  </p>
                )}

                <ul className="mb-2 space-y-1">
                  {[cluster.primary, ...cluster.duplicates].map((c) => (
                    <li key={c.id} className="text-xs text-slate-500">
                      • {c.email ?? "no email"} · {c.company ?? "no company"} · added{" "}
                      {relTime(c.created_at)} · {c.sources?.length ? c.sources.join("+") : c.source}
                    </li>
                  ))}
                </ul>

                {cluster.conflicts.length > 0 && (
                  <div className="mb-2 space-y-2 rounded-md bg-amber-50/60 p-2.5">
                    {cluster.conflicts.map((conflict) => (
                      <div key={conflict.key}>
                        <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                          {conflict.label}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {conflict.options.map((option) => {
                            const chosen = resolutions[idx]?.[conflict.key] === option.value;
                            const display =
                              conflict.key === "bin_id" ? binName(option.value) : option.label;
                            return (
                              <button
                                key={option.value}
                                onClick={() => choose(idx, conflict.key, option.value)}
                                className={`rounded-full border px-2.5 py-1 text-xs font-medium transition-colors ${
                                  chosen
                                    ? "border-blue-600 bg-blue-600 text-white"
                                    : "border-slate-300 bg-white text-slate-600 hover:border-blue-400"
                                }`}
                              >
                                {display}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex justify-end">
                  <Button
                    variant={cluster.conflicts.length === 0 ? "secondary" : "primary"}
                    busy={busy === idx}
                    disabled={!isResolved(cluster, idx) || busy !== null}
                    onClick={() => void mergeOne(cluster, idx)}
                  >
                    <GitMerge className="h-4 w-4" /> Merge
                  </Button>
                </div>
              </Card>
            ))}
          </div>

          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>
      )}
    </Modal>
  );
}
