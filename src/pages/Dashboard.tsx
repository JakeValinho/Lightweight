import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { contactName, type Campaign, type Contact, type EmailLog } from "../lib/types";
import { Card, PageHeader, Spinner } from "../components/ui";

interface UpcomingSend {
  id: string;
  scheduled_at: string;
  campaign: { id: string; name: string; status: string };
  contact: { first_name: string | null; last_name: string | null; email: string | null } | null;
}

export default function Dashboard() {
  const [contacts, setContacts] = useState<Pick<Contact, "id" | "company" | "city" | "last_contacted_at">[]>([]);
  const [recentEmails, setRecentEmails] = useState<EmailLog[]>([]);
  const [emails30d, setEmails30d] = useState(0);
  const [campaigns, setCampaigns] = useState<Pick<Campaign, "id" | "status">[]>([]);
  const [upcoming, setUpcoming] = useState<UpcomingSend[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const since = new Date(Date.now() - 30 * 86400000).toISOString();
    Promise.all([
      supabase.from("contacts").select("id, company, city, last_contacted_at"),
      supabase.from("email_log").select("*").order("sent_at", { ascending: false }).limit(8),
      supabase.from("email_log").select("id", { count: "exact", head: true }).gte("sent_at", since),
      supabase.from("campaigns").select("id, status"),
      supabase
        .from("campaign_recipients")
        .select("id, scheduled_at, campaign:campaigns!inner(id, name, status), contact:contacts(first_name, last_name, email)")
        .eq("status", "pending")
        .eq("campaign.status", "active")
        .order("scheduled_at", { ascending: true })
        .limit(5),
    ]).then(([c, recent, count30, camps, up]) => {
      setContacts((c.data as typeof contacts) ?? []);
      setRecentEmails((recent.data as EmailLog[]) ?? []);
      setEmails30d(count30.count ?? 0);
      setCampaigns((camps.data as typeof campaigns) ?? []);
      setUpcoming((up.data as unknown as UpcomingSend[]) ?? []);
      setLoading(false);
    });
  }, []);

  const companies = useMemo(() => topCounts(contacts.map((c) => c.company)), [contacts]);
  const cities = useMemo(() => topCounts(contacts.map((c) => c.city)), [contacts]);
  const neverContacted = useMemo(
    () => contacts.filter((c) => !c.last_contacted_at).length,
    [contacts],
  );
  const activeCampaigns = campaigns.filter((c) => c.status === "active").length;

  if (loading) return <Spinner label="Loading dashboard…" />;

  return (
    <div>
      <PageHeader title="Dashboard" subtitle="Where your network stands right now" />

      {/* KPI row */}
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <StatTile label="Contacts" value={contacts.length} />
        <StatTile label="Companies" value={companies.totalDistinct} />
        <StatTile label="Cities" value={cities.totalDistinct} />
        <StatTile label="Emails sent, last 30 days" value={emails30d} />
        <StatTile label="Active campaigns" value={activeCampaigns} />
      </div>

      {neverContacted > 0 && contacts.length > 0 && (
        <p className="mb-6 -mt-3 text-sm text-slate-500">
          {neverContacted} of your contacts have never been emailed through the app —{" "}
          <Link to="/contacts" className="font-medium text-blue-700 hover:underline">
            find someone to reach out to
          </Link>
          .
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <BarListCard
          title="Where your network works"
          rows={companies.top}
          emptyHint="Add companies to your contacts to see this."
        />
        <BarListCard
          title="Where your network lives"
          rows={cities.top}
          emptyHint="Add cities to your contacts to see this."
        />

        <Card className="p-4">
          <h2 className="mb-3 text-sm font-semibold text-slate-700">Recent activity</h2>
          {recentEmails.length === 0 ? (
            <p className="text-sm text-slate-400">No emails sent yet.</p>
          ) : (
            <ul className="space-y-2.5">
              {recentEmails.map((e) => (
                <li key={e.id} className="flex items-baseline justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-slate-700">{e.subject}</div>
                    <div className="truncate text-xs text-slate-400">to {e.to_email}</div>
                  </div>
                  <span className="shrink-0 text-xs text-slate-400">
                    {new Date(e.sent_at).toLocaleDateString()}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-4">
          <h2 className="mb-3 text-sm font-semibold text-slate-700">Upcoming drip sends</h2>
          {upcoming.length === 0 ? (
            <p className="text-sm text-slate-400">
              Nothing queued — activate a <Link to="/campaigns" className="text-blue-700 hover:underline">campaign</Link> to start a drip.
            </p>
          ) : (
            <ul className="space-y-2.5">
              {upcoming.map((u) => (
                <li key={u.id} className="flex items-baseline justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <div className="truncate font-medium text-slate-700">
                      {u.contact ? contactName(u.contact) : "(deleted contact)"}
                    </div>
                    <div className="truncate text-xs text-slate-400">{u.campaign.name}</div>
                  </div>
                  <span className="shrink-0 text-xs text-slate-400">
                    {new Date(u.scheduled_at).toLocaleDateString()}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

function StatTile({ label, value }: { label: string; value: number }) {
  return (
    <Card className="px-4 py-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold text-slate-900">
        {value.toLocaleString()}
      </div>
    </Card>
  );
}

function topCounts(values: (string | null)[]): {
  top: { label: string; count: number }[];
  totalDistinct: number;
} {
  const counts = new Map<string, number>();
  for (const v of values) {
    if (!v) continue;
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  return {
    top: sorted.slice(0, 7).map(([label, count]) => ({ label, count })),
    totalDistinct: counts.size,
  };
}

function BarListCard({
  title,
  rows,
  emptyHint,
}: {
  title: string;
  rows: { label: string; count: number }[];
  emptyHint: string;
}) {
  const max = rows[0]?.count ?? 0;
  return (
    <Card className="p-4">
      <h2 className="mb-3 text-sm font-semibold text-slate-700">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-400">{emptyHint}</p>
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.label} className="flex items-center gap-3 text-sm">
              <span className="w-36 shrink-0 truncate text-slate-600" title={r.label}>
                {r.label}
              </span>
              <span className="h-2 flex-1 overflow-hidden rounded-r-[4px] bg-slate-100">
                <span
                  className="block h-full rounded-r-[4px] bg-blue-600"
                  style={{ width: `${max > 0 ? (r.count / max) * 100 : 0}%` }}
                />
              </span>
              <span className="w-8 shrink-0 text-right font-medium tabular-nums text-slate-700">
                {r.count}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
