import { useEffect, useState } from "react";
import { CheckCircle2, Download, RefreshCw, XCircle } from "lucide-react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../hooks/useAuth";
import { ReauthError, syncActivity } from "../lib/google-sync";
import { relTime } from "../lib/time";
import type { Contact, SyncState } from "../lib/types";
import { Button, Card, PageHeader, Spinner } from "../components/ui";

export default function SettingsPage() {
  const { session, signInWithGoogle } = useAuth();
  const [hasToken, setHasToken] = useState<boolean | null>(null);
  const [exporting, setExporting] = useState(false);
  const [syncState, setSyncState] = useState<SyncState | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);
  const [syncNeedsReauth, setSyncNeedsReauth] = useState(false);

  useEffect(() => {
    supabase
      .from("google_tokens")
      .select("user_id")
      .maybeSingle()
      .then(({ data }) => setHasToken(!!data));
    supabase
      .from("sync_state")
      .select("*")
      .maybeSingle()
      .then(({ data }) => setSyncState((data as SyncState) ?? null));
  }, []);

  async function runSync() {
    if (!session) return;
    setSyncBusy(true);
    setSyncMsg("Syncing…");
    setSyncNeedsReauth(false);
    try {
      const { data } = await supabase.from("contacts").select("*");
      const res = await syncActivity(session, (data as Contact[]) ?? [], (p) =>
        setSyncMsg(`Reading mail… ${p.done}/${p.total}`),
      );
      setSyncMsg(
        `Done — updated ${res.emailsUpdated} email dates and ${res.meetingsUpdated} meeting dates.`,
      );
      const { data: s } = await supabase.from("sync_state").select("*").maybeSingle();
      setSyncState((s as SyncState) ?? null);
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

  async function exportData() {
    setExporting(true);
    const [contacts, bins, groups, memberships, campaigns, log] = await Promise.all([
      supabase.from("contacts").select("*"),
      supabase.from("bins").select("*"),
      supabase.from("groups").select("*"),
      supabase.from("contact_groups").select("*"),
      supabase.from("campaigns").select("*"),
      supabase.from("email_log").select("*"),
    ]);
    const blob = new Blob(
      [
        JSON.stringify(
          {
            exported_at: new Date().toISOString(),
            contacts: contacts.data,
            bins: bins.data,
            groups: groups.data,
            contact_groups: memberships.data,
            campaigns: campaigns.data,
            email_log: log.data,
          },
          null,
          2,
        ),
      ],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `lightweight-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setExporting(false);
  }

  if (hasToken === null) return <Spinner label="Loading…" />;

  return (
    <div className="max-w-3xl">
      <PageHeader title="Settings" />

      <div className="space-y-4">
        <Card className="p-5">
          <h2 className="mb-2 text-sm font-semibold text-slate-700">Google connection</h2>
          {hasToken ? (
            <div className="flex items-center gap-2 text-sm text-emerald-700">
              <CheckCircle2 className="h-4 w-4" />
              Gmail is connected — the app can send email as{" "}
              <span className="font-medium">{session?.user.email}</span>, including scheduled
              drip sends while you're offline.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-sm text-amber-700">
                <XCircle className="h-4 w-4" />
                No Gmail sending permission stored yet.
              </div>
              <Button onClick={() => void signInWithGoogle()}>Reconnect Google</Button>
            </div>
          )}
          <p className="mt-3 text-xs text-slate-400">
            If sending ever fails with a permissions error, reconnect Google here — signing in
            again refreshes the stored token.
          </p>
        </Card>

        <Card className="p-5">
          <h2 className="mb-2 text-sm font-semibold text-slate-700">Activity sync</h2>
          <p className="mb-3 text-sm text-slate-500">
            Reads your recent Gmail and Google Calendar to fill in each contact's “last
            spoke” — last email either direction and last meeting you both attended.
            {syncState?.gmail_synced_at && (
              <> Last synced {relTime(syncState.gmail_synced_at)}.</>
            )}
          </p>
          {syncNeedsReauth ? (
            <div className="space-y-2">
              <p className="text-sm text-amber-700">
                Needs a fresh Google sign-in to grant read access to Gmail &amp; Calendar.
              </p>
              <Button onClick={() => void signInWithGoogle()}>Reconnect Google</Button>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <Button variant="secondary" onClick={() => void runSync()} busy={syncBusy}>
                <RefreshCw className="h-4 w-4" /> Sync now
              </Button>
              {syncMsg && <span className="text-sm text-slate-500">{syncMsg}</span>}
            </div>
          )}
        </Card>

        <Card className="p-5">
          <h2 className="mb-2 text-sm font-semibold text-slate-700">Your data</h2>
          <p className="mb-3 text-sm text-slate-500">
            Download everything (contacts, bins, groups, campaigns, email log) as JSON.
          </p>
          <Button variant="secondary" onClick={() => void exportData()} busy={exporting}>
            <Download className="h-4 w-4" /> Export JSON
          </Button>
        </Card>

        <Card className="p-5">
          <h2 className="mb-2 text-sm font-semibold text-slate-700">Scheduled sending</h2>
          <p className="text-sm text-slate-500">
            Drip campaigns are processed hourly by a scheduled job (see the pg_cron snippet at
            the bottom of the database migration). You can also trigger a run manually from any
            campaign's page with “Process due now”.
          </p>
        </Card>
      </div>
    </div>
  );
}
