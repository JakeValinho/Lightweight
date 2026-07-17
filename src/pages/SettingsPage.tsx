import { useEffect, useState, type ReactNode } from "react";
import {
  CalendarDays,
  Clock,
  Download,
  Linkedin,
  Mail,
  RefreshCw,
  Send,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import { fetchAll } from "../lib/fetchAll";
import { invalidateStore } from "../lib/store";
import { supabase } from "../lib/supabase";
import { useAuth } from "../hooks/useAuth";
import { ReauthError, syncActivity } from "../lib/google-sync";
import { relTime } from "../lib/time";
import type { Contact, SyncState } from "../lib/types";
import { Badge, Button, Card, PageHeader, Spinner } from "../components/ui";

function SettingCard({
  icon: Icon,
  tint,
  title,
  status,
  children,
}: {
  icon: LucideIcon;
  tint: string; // e.g. "bg-red-100 text-red-600"
  title: string;
  status?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className={`flex h-10 w-10 items-center justify-center rounded-lg ${tint}`}>
            <Icon className="h-5 w-5" />
          </div>
          <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
        </div>
        {status}
      </div>
      {children}
    </Card>
  );
}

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
      const data = await fetchAll<Contact>("contacts");
      const res = await syncActivity(session, data, (p) =>
        setSyncMsg(`Reading mail… ${p.done}/${p.total}`),
      );
      setSyncMsg(
        `Done — updated ${res.emailsUpdated} email dates and ${res.meetingsUpdated} meeting dates.`,
      );
      void invalidateStore(); // pages cache contacts — pick up the new dates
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
      fetchAll("contacts"),
      supabase.from("bins").select("*"),
      supabase.from("groups").select("*"),
      fetchAll("contact_groups", "*", { order: "contact_id" }),
      supabase.from("campaigns").select("*"),
      fetchAll("email_log"),
    ]);
    const blob = new Blob(
      [
        JSON.stringify(
          {
            exported_at: new Date().toISOString(),
            contacts,
            bins: bins.data,
            groups: groups.data,
            contact_groups: memberships,
            campaigns: campaigns.data,
            email_log: log,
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
    <div className="max-w-4xl">
      <PageHeader title="Settings" subtitle={session?.user.email ?? undefined} />

      <div className="grid gap-4 md:grid-cols-2">
        <SettingCard
          icon={Mail}
          tint="bg-red-100 text-red-600"
          title="Gmail"
          status={
            hasToken ? <Badge color="green">connected</Badge> : <Badge color="amber">not connected</Badge>
          }
        >
          {hasToken ? (
            <p className="text-sm text-slate-500">
              Sending as <span className="font-medium text-slate-700">{session?.user.email}</span>,
              including scheduled drip sends while you're offline. Gmail is also scanned
              for contact discovery and per-contact email history.
            </p>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-slate-500">
                No sending permission stored yet — sign in with Google to connect.
              </p>
              <Button onClick={() => void signInWithGoogle()}>Connect Google</Button>
            </div>
          )}
          <p className="mt-3 text-xs text-slate-400">
            If sending or scanning ever fails with a permissions error, reconnecting here
            refreshes the stored token.
          </p>
        </SettingCard>

        <SettingCard
          icon={CalendarDays}
          tint="bg-blue-100 text-blue-600"
          title="Calendar & activity sync"
          status={
            syncState?.gmail_synced_at ? (
              <Badge color="blue">synced {relTime(syncState.gmail_synced_at)}</Badge>
            ) : (
              <Badge>never synced</Badge>
            )
          }
        >
          <p className="mb-3 text-sm text-slate-500">
            Reads recent Gmail and Google Calendar to fill in each contact's “last spoke” —
            last email either direction and last meeting together. You can also import
            people from your meetings: Contacts → Import → Scan Calendar.
          </p>
          {syncNeedsReauth ? (
            <div className="space-y-2">
              <p className="text-sm text-amber-700">
                Needs a fresh Google sign-in to grant read access.
              </p>
              <Button onClick={() => void signInWithGoogle()}>Reconnect Google</Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="secondary" onClick={() => void runSync()} busy={syncBusy}>
                <RefreshCw className="h-4 w-4" /> Sync now
              </Button>
              {syncMsg && <span className="text-sm text-slate-500">{syncMsg}</span>}
            </div>
          )}
        </SettingCard>

        <SettingCard icon={Linkedin} tint="bg-sky-100 text-sky-700" title="LinkedIn">
          <p className="mb-2 text-sm text-slate-500">
            There's no "log in with LinkedIn" — their API doesn't expose connections to any
            app. Instead, the <span className="font-medium">Chrome extension</span> works
            through your normal linkedin.com login:
          </p>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600">
            <li>
              <code className="rounded bg-slate-100 px-1 py-0.5 text-xs">chrome://extensions</code>{" "}
              → Developer mode → <span className="font-medium">Load unpacked</span> → the
              project's <code className="rounded bg-slate-100 px-1 py-0.5 text-xs">extension/</code> folder.
            </li>
            <li>Open this app while signed in (the extension picks up your session).</li>
            <li>
              Browse linkedin.com — the blue <span className="font-medium">L</span> button
              (bottom-right) adds people from profiles and syncs your connections to catch
              job changes.
            </li>
          </ol>
          <p className="mt-2 text-xs text-slate-400">
            No LinkedIn login for the extension either — being signed into linkedin.com in
            Chrome is the whole requirement. You can also import a LinkedIn export file:
            Contacts → Import → LinkedIn export.
          </p>
        </SettingCard>

        <SettingCard icon={Clock} tint="bg-amber-100 text-amber-600" title="Scheduled sending">
          <p className="text-sm text-slate-500">
            Drip campaigns are processed hourly by a scheduled job (the pg_cron snippet at
            the bottom of the database migration). You can always trigger a run manually
            with <span className="font-medium">Process due now</span> on any campaign.
          </p>
          <div className="mt-3 flex items-center gap-1.5 text-xs text-slate-400">
            <Send className="h-3.5 w-3.5" />
            Every email sends from your own Gmail — nothing goes through third-party senders.
          </div>
        </SettingCard>

        <SettingCard icon={Download} tint="bg-emerald-100 text-emerald-600" title="Your data">
          <p className="mb-3 text-sm text-slate-500">
            Download everything — contacts, bins, groups, campaigns, email log — as JSON.
          </p>
          <Button variant="secondary" onClick={() => void exportData()} busy={exporting}>
            <Download className="h-4 w-4" /> Export JSON
          </Button>
          <div className="mt-3 flex items-center gap-1.5 text-xs text-slate-400">
            <ShieldCheck className="h-3.5 w-3.5" />
            Stored in your own Supabase project, protected by row-level security.
          </div>
        </SettingCard>
      </div>
    </div>
  );
}
