import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, Play } from "lucide-react";
import { api, type QueueRow } from "@/lib/api";
import { useAuth, useMe } from "@/lib/auth";
import { cfg, stageLabel } from "@/lib/config";
import { firstName, greeting, inr, longToday } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Page } from "@/components/shell";
import { Button, Card, Chip, Empty, ErrorBox, Label, Loading, Seg, type Tone } from "@/components/ui";
import { CallBtn, HeatChip, ProductTag, WaBtn } from "@/components/lead-bits";
import { useCall, type CallTarget } from "@/components/call-flow";

const TAG: Record<QueueRow["tag"], { tone: Tone; text: (r: QueueRow) => string }> = {
  overdue: { tone: "red", text: (r) => `Overdue ${r.days_overdue} day${r.days_overdue === 1 ? "" : "s"}` },
  due_today: { tone: "amber", text: () => "Due today" },
  proposal: { tone: "green", text: () => "Proposal sent" },
  new: { tone: "blue", text: () => "New · not called" },
  no_date: { tone: "grey", text: () => "No date set" },
};

export default function Today() {
  const me = useMe();
  const { isManager } = useAuth();
  const [team, setTeam] = useState(false);
  const queue = useQuery({ queryKey: ["queue", team], queryFn: () => api.queue(team) });
  const stats = useQuery({ queryKey: ["stats", team], queryFn: () => api.stats(team) });
  const stuck = useQuery({ queryKey: ["stuck", team], queryFn: () => api.stuck(team) });
  const pending = useQuery({ queryKey: ["entries", "pending"], queryFn: () => api.entries("pending"), enabled: me.can_approve });
  const { startCall, whatsapp } = useCall();
  const nav = useNavigate();

  const rows = queue.data ?? [];
  const targets: CallTarget[] = rows.map((r) => ({ id: r.lead_id, name: r.name, heat: r.heat, stage: r.stage }));
  const s = stats.data;
  const pct = s ? Math.min(100, Math.round((s.calls / Math.max(1, s.target)) * 100)) : 0;

  return (
    <Page title="Today" extra={isManager && <Seg value={team ? "team" : "mine"} onChange={(v) => setTeam(v === "team")}
      options={[{ value: "mine", label: "My list" }, { value: "team", label: "Whole team" }]} />}>
      <div className="grid gap-5 xl:grid-cols-[1fr_340px]">
        <div className="flex min-w-0 flex-col gap-[18px]">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <div className="text-[21px] font-extrabold lg:text-[24px]">{greeting()}, {firstName(me.full_name)}</div>
              <div className="mt-0.5 text-muted">{longToday()} · <b className="text-ink">{rows.length} {rows.length === 1 ? "person" : "people"} to call</b>{team ? " across the team" : " today"}</div>
            </div>
            {!team && rows.length > 0 && (
              <Button variant="go" size="lg" className="w-full sm:ml-auto sm:w-auto" onClick={() => startCall(targets[0], targets)}>
                <Play className="size-4 fill-white" /> Start calling
              </Button>
            )}
          </div>

          {isManager && <Seg className="md:hidden" value={team ? "team" : "mine"} onChange={(v) => setTeam(v === "team")}
            options={[{ value: "mine", label: "My list" }, { value: "team", label: "Whole team" }]} />}

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-3.5">
            <Tile label="Calls today" value={<>{s?.calls ?? "–"}<span className="text-[16px] font-semibold text-muted"> / {s?.target ?? 40}</span></>}>
              <div className="mt-2.5 h-1.5 overflow-hidden rounded-md bg-grey-pale"><b className="block h-full rounded-md bg-leaf" style={{ width: `${pct}%` }} /></div>
            </Tile>
            <Tile label="Connected" value={s?.connected ?? "–"} sub={s && s.calls ? `${Math.round((s.connected / s.calls) * 100)}% pick-up rate` : "No calls yet"} />
            <Tile label="Meetings fixed" value={s?.meetings_fixed ?? "–"} sub="today" />
            <Tile label="New SIP today" value={<span className="text-go">{inr(s?.new_sip_per_month ?? 0)}</span>}
              sub={s ? `per month · ${s.new_sip_count} SIP${s.new_sip_count === 1 ? "" : "s"}${s.invested_today ? ` · ${inr(s.invested_today)} other` : ""}` : ""} />
          </div>

          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-baseline gap-x-2.5 border-b border-line px-[18px] py-3.5">
              <b className="text-[15px]">Call now, in this order</b>
              <span className="text-[12.5px] text-muted">Overdue first, then due today, proposals, new leads</span>
            </div>
            {queue.isLoading ? <Loading /> : queue.error ? <div className="p-4"><ErrorBox error={queue.error} /></div> : rows.length === 0 ? (
              <Empty icon={<CheckCircle2 className="size-8 text-go" />} title="Nobody left to call today">
                Every lead has a future date. New enquiries will appear here as they come in.
              </Empty>
            ) : rows.map((r) => (
              <div key={r.lead_id} className="flex items-center gap-3 border-t border-line px-4 py-3 first:border-t-0 lg:gap-3.5 lg:px-[18px]">
                <button className="min-w-0 flex-1 text-left" onClick={() => nav(`/leads/${r.lead_id}`)}>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <b className="text-[14px]">{r.name}</b><HeatChip heat={r.heat} />
                    <span className="hidden gap-1.5 sm:flex">{r.products.map((p) => <ProductTag key={p} code={p} />)}</span>
                  </div>
                  <div className="mt-0.5 truncate text-[12.5px] text-muted">
                    {r.next_step || (r.stage === "new" ? "First call" : stageLabel(r.stage))}{r.city ? ` · ${r.city}` : ""}
                  </div>
                  <Chip tone={TAG[r.tag].tone} className="mt-1.5 sm:hidden">{TAG[r.tag].text(r)}</Chip>
                </button>
                <Chip tone={TAG[r.tag].tone} className="hidden sm:inline-flex">{TAG[r.tag].text(r)}</Chip>
                <WaBtn onClick={() => whatsapp(r.lead_id)} className="hidden sm:grid" />
                <CallBtn onClick={() => startCall({ id: r.lead_id, name: r.name, heat: r.heat, stage: r.stage }, targets)} />
              </div>
            ))}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          {stuck.data && stuck.data.length > 0 && (
            <Card className="border-[#F3C4C4] bg-[#FFF8F8] p-4">
              <b className="flex items-center gap-1.5 text-[14px] text-bad"><AlertTriangle className="size-4" /> {stuck.data.length} lead{stuck.data.length > 1 ? "s" : ""} stuck</b>
              <div className="mt-1 leading-normal">Not moved for {cfg.sales.stuckAfterWorkingDays}+ working days. Call them and move each to its next stage.</div>
              <div className="mt-2.5 flex flex-col gap-1.5 font-semibold">
                {stuck.data.slice(0, 8).map((x) => (
                  <Link key={x.lead_id} to={`/leads/${x.lead_id}`} className="hover:underline">{x.name} · {stageLabel(x.stage)} · {x.working_days} days</Link>
                ))}
                {stuck.data.length > 8 && <span className="text-muted">and {stuck.data.length - 8} more</span>}
              </div>
            </Card>
          )}
          {me.can_approve && !!pending.data?.length && (
            <Card className="border-sky-line bg-sky-pale p-4">
              <Label className="text-sky-ink">Needs your approval</Label>
              <div className="mt-1.5 text-[26px] font-extrabold num">{pending.data.length}</div>
              <div className="text-[12.5px] text-muted">investment{pending.data.length > 1 ? "s" : ""} recorded by the team · {inr(pending.data.reduce((a, e) => a + Number(e.amount), 0))}</div>
              <Link to="/investments?tab=approve"><Button size="sm" variant="primary" className="mt-3">Review now</Button></Link>
            </Card>
          )}
          <Card className="p-4">
            <b className="text-[14px]">How the list is ordered</b>
            <ol className="mt-2.5 flex flex-col gap-1.5 text-[12.5px] text-muted">
              <li><Chip tone="red">Overdue</Chip> next step date has passed</li>
              <li><Chip tone="amber">Due today</Chip> next step is today</li>
              <li><Chip tone="green">Proposal sent</Chip> waiting for a yes</li>
              <li><Chip tone="blue">New</Chip> never called yet</li>
              <li><Chip tone="grey">No date set</Chip> talking, but no next date</li>
            </ol>
            <div className="mt-3 text-[12px] leading-relaxed text-muted">“Not now” leads stay hidden until their try-again date. Ties: the oldest lead first.</div>
          </Card>
        </div>
      </div>
    </Page>
  );
}

function Tile({ label, value, sub, children }: { label: string; value: React.ReactNode; sub?: string; children?: React.ReactNode }) {
  return (
    <Card className="px-4 py-3.5 lg:px-[18px] lg:py-4">
      <Label>{label}</Label>
      <div className={cn("mt-1.5 text-[24px] font-extrabold tracking-tight num lg:text-[28px]")}>{value}</div>
      {sub && <div className="mt-0.5 text-[12px] text-muted">{sub}</div>}
      {children}
    </Card>
  );
}
