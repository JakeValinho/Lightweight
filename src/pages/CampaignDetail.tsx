import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Pause, Play, RefreshCw, Trash2 } from "lucide-react";
import { fetchAll } from "../lib/fetchAll";
import { callFunction, supabase } from "../lib/supabase";
import {
  contactName,
  type Campaign,
  type CampaignRecipient,
  type CampaignStatus,
  type RecipientStatus,
} from "../lib/types";
import { minutesToLabel } from "../lib/schedule";
import { Badge, Button, Card, Field, Input, PageHeader, Spinner, Textarea } from "../components/ui";

const recipientColor: Record<RecipientStatus, "slate" | "green" | "red" | "amber"> = {
  pending: "slate",
  sent: "green",
  failed: "red",
  skipped: "amber",
};

export default function CampaignDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [recipients, setRecipients] = useState<CampaignRecipient[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    if (!id) return;
    const [c, r] = await Promise.all([
      supabase.from("campaigns").select("*").eq("id", id).maybeSingle(),
      fetchAll<CampaignRecipient>("campaign_recipients", "*, contact:contacts(*)", {
        modify: (q) => q.eq("campaign_id", id),
      }),
    ]);
    setCampaign((c.data as Campaign) ?? null);
    setRecipients(r.sort((a, b) => a.position - b.position));
    setLoading(false);
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function setStatus(status: CampaignStatus) {
    if (!campaign) return;
    await supabase.from("campaigns").update({ status }).eq("id", campaign.id);
    setCampaign({ ...campaign, status });
  }

  async function saveMessage() {
    if (!campaign) return;
    setSaving(true);
    setError(null);
    const { error: err } = await supabase
      .from("campaigns")
      .update({ subject: campaign.subject, body: campaign.body, name: campaign.name })
      .eq("id", campaign.id);
    setSaving(false);
    if (err) setError(err.message);
    else setNotice("Saved ✓");
  }

  async function processNow() {
    setProcessing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await callFunction<{ sent: number; failed: number; processed: number }>(
        "process-campaigns",
        {},
      );
      setNotice(
        res.processed === 0
          ? "Nothing is due yet."
          : `Processed ${res.processed} — ${res.sent} sent, ${res.failed} failed.`,
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Processing failed");
    } finally {
      setProcessing(false);
    }
  }

  async function removeRecipient(r: CampaignRecipient) {
    await supabase.from("campaign_recipients").delete().eq("id", r.id);
    await load();
  }

  async function removeCampaign() {
    if (!campaign) return;
    if (!confirm(`Delete campaign "${campaign.name}"? Already-sent emails stay in the log.`))
      return;
    await supabase.from("campaigns").delete().eq("id", campaign.id);
    navigate("/campaigns");
  }

  if (loading) return <Spinner label="Loading…" />;
  if (!campaign) {
    return (
      <div>
        <p className="text-sm text-slate-500">Campaign not found.</p>
        <Link to="/campaigns" className="text-sm text-blue-700 hover:underline">
          ← Back to campaigns
        </Link>
      </div>
    );
  }

  const sent = recipients.filter((r) => r.status === "sent").length;

  return (
    <div>
      <Link
        to="/campaigns"
        className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700"
      >
        <ArrowLeft className="h-4 w-4" /> Campaigns
      </Link>

      <PageHeader
        title={campaign.name}
        subtitle={`${sent}/${recipients.length} sent · every ${campaign.interval_days} day${campaign.interval_days === 1 ? "" : "s"}`}
        actions={
          <>
            {campaign.status === "draft" || campaign.status === "paused" ? (
              <Button onClick={() => void setStatus("active")}>
                <Play className="h-4 w-4" /> {campaign.status === "draft" ? "Activate" : "Resume"}
              </Button>
            ) : campaign.status === "active" ? (
              <Button variant="secondary" onClick={() => void setStatus("paused")}>
                <Pause className="h-4 w-4" /> Pause
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => void processNow()} busy={processing}>
              <RefreshCw className="h-4 w-4" /> Process due now
            </Button>
            <Button variant="danger" onClick={() => void removeCampaign()}>
              <Trash2 className="h-4 w-4" />
            </Button>
          </>
        }
      />

      <div className="mb-4 flex items-center gap-2">
        <Badge
          color={
            campaign.status === "active"
              ? "green"
              : campaign.status === "paused"
                ? "amber"
                : campaign.status === "completed"
                  ? "blue"
                  : "slate"
          }
        >
          {campaign.status}
        </Badge>
        {campaign.status === "draft" && (
          <span className="text-xs text-slate-400">
            Drafts never send — activate when the message is ready.
          </span>
        )}
        <span className="text-xs text-slate-400">
          Sends {minutesToLabel(campaign.send_window_start ?? 540)}–
          {minutesToLabel(campaign.send_window_end ?? 660)}
          {campaign.use_recipient_timezone ? ", recipient's local time" : ", your local time"}
          {(campaign.follow_ups?.length ?? 0) > 0 &&
            ` · ${campaign.follow_ups.length} follow-up${campaign.follow_ups.length === 1 ? "" : "s"} (skipped if they reply)`}
        </span>
        {notice && <span className="text-sm font-medium text-emerald-600">{notice}</span>}
        {error && <span className="text-sm text-red-600">{error}</span>}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <h2 className="mb-3 text-sm font-semibold text-slate-700">Message template</h2>
          <div className="space-y-3">
            <Field label="Campaign name">
              <Input
                value={campaign.name}
                onChange={(e) => setCampaign({ ...campaign, name: e.target.value })}
              />
            </Field>
            <Field label="Subject">
              <Input
                value={campaign.subject}
                onChange={(e) => setCampaign({ ...campaign, subject: e.target.value })}
              />
            </Field>
            <Field
              label="Body"
              hint="[first_name] [name] [company] [title] [city] {{my_name}} … filled per recipient; custom {fields} use each person's saved values."
            >
              <Textarea
                rows={10}
                value={campaign.body}
                onChange={(e) => setCampaign({ ...campaign, body: e.target.value })}
              />
            </Field>
            <Button onClick={() => void saveMessage()} busy={saving}>
              Save message
            </Button>
          </div>
        </Card>

        <Card className="p-4">
          <h2 className="mb-3 text-sm font-semibold text-slate-700">
            Send timeline ({recipients.length})
          </h2>
          {recipients.length === 0 ? (
            <p className="text-sm text-slate-400">No recipients.</p>
          ) : (
            <ol className="space-y-2">
              {recipients.map((r) => (
                <li
                  key={r.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-slate-100 px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-slate-700">
                      {r.contact ? contactName(r.contact) : "(deleted contact)"}
                    </div>
                    <div className="text-xs text-slate-400">
                      {r.status === "sent" && r.sent_at
                        ? `sent ${new Date(r.sent_at).toLocaleDateString()}`
                        : `scheduled ${new Date(r.scheduled_at).toLocaleDateString()}`}
                      {r.error && <span className="text-red-500"> · {r.error}</span>}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {r.stage > 0 && <Badge color="amber">follow-up {r.stage}</Badge>}
                    <Badge color={recipientColor[r.status]}>{r.status}</Badge>
                    {r.status === "pending" && (
                      <button
                        className="rounded p-1 text-slate-300 hover:bg-red-50 hover:text-red-600"
                        title="Remove from campaign"
                        onClick={() => void removeRecipient(r)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>
    </div>
  );
}
