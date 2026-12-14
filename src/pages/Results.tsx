// Results: calls, pick-ups, meetings, proposals, money and attendance per person and branch,
// for today, yesterday, this week, this month or last month. Managers see the whole team; a
// caller sees their own row. "Day report" turns the same numbers into a WhatsApp message.
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Copy, Send } from "lucide-react";
import { toast } from "sonner";
import { api, type ResultRow } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { BRANCHES, branchLabel } from "@/lib/config";
import { inrShort, timeOf, todayISO } from "@/lib/format";
import { byBranch, n, pct, periodOf, reportText, totals, whatsappShareUrl, type PeriodKey } from "@/lib/report";
import { cn } from "@/lib/utils";
import { Page } from "@/components/shell";
import { Avatar, Button, Card, Chip, Dialog, Empty, ErrorBox, Label, Loading, Seg, Select } from "@/components/ui";

const PERIODS: { value: PeriodKey; label: string }[] = [
  { value: "today", label: "Today" }, { value: "yesterday", label: "Yesterday" },
  { value: "week", label: "This week" }, { value: "month", label: "This month" }, { value: "last_month", label: "Last month" },
];

export default function Results() {
  const { isManager } = useAuth();
  const [sp, setSp] = useSearchParams();
  const key = (sp.get("p") as PeriodKey) || "today";
  const branch = isManager ? sp.get("branch") ?? "" : "";
  const period = periodOf(key, todayISO());
  const oneDay = period.from === period.to;
  const setParam = (k: string, v: string) => { const x = new URLSearchParams(sp); if (v) x.set(k, v); else x.delete(k); setSp(x, { replace: true }); };
  const res = useQuery({ queryKey: ["results", period.from, period.to, branch], queryFn: () => api.results(period.from, period.to, branch) });
  const [sharing, setSharing] = useState(false);
  const rows = res.data ?? [];
  const t = totals(rows);
  const loans = rows.some((r) => n(r.loans) > 0);

  // Branch groups, in settings order, when a manager looks at every branch.
  const groups = useMemo(() => {
    if (!isManager || branch) return [{ branch: "", rows: byBranch(rows) }];
    const order = [...BRANCHES, ""];
    const by = new Map<string, ResultRow[]>();
    for (const r of byBranch(rows)) by.set(r.branch ?? "", [...(by.get(r.branch ?? "") ?? []), r]);
    return [...by.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map(([b, rs]) => ({ branch: b, rows: rs }));
  }, [rows, isManager, branch]);

  return (
    <Page title="Results" extra={<span className="text-muted">{isManager ? "Effort and results, per person and branch." : "Your calls, meetings and money."}</span>}
      actions={<Button size="sm" variant="go" disabled={!rows.length} onClick={() => setSharing(true)}><Send className="size-4" />{oneDay ? "Day report" : "Share results"}</Button>}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <Seg value={key} onChange={(v) => setParam("p", v === "today" ? "" : v)} options={PERIODS} />
          {isManager && BRANCHES.length > 1 && (
            <Select value={branch} onChange={(e) => setParam("branch", e.target.value)} aria-label="Branch" className="h-[34px] w-auto rounded-lg py-0 pl-3 text-[12.5px] font-medium">
              <option value="">Branch: All</option>{BRANCHES.map((b) => <option key={b} value={b}>{branchLabel(b)}</option>)}
            </Select>
          )}
          <span className="text-[12.5px] text-muted">{oneDay ? "" : `${rows[0]?.working_days ?? "–"} working days so far`}</span>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
          <Tile label="Calls" value={<>{t.calls}<span className="text-[15px] font-semibold text-muted"> / {t.target}</span></>} sub={`${pct(t.calls, t.target)}% of target`} bar={pct(t.calls, t.target)} />
          <Tile label="Picked up" value={t.connected} sub={`${pct(t.connected, t.calls)}% of calls`} />
          <Tile label="Meetings fixed" value={t.meetings} sub={`${t.proposals} proposal${t.proposals === 1 ? "" : "s"} sent`} />
          <Tile label="New SIP book" value={<span className="text-go">{inrShort(t.sip)}</span>} sub="per month · approved" />
          <Tile label="Lumpsum · premium" value={inrShort(t.lumpsum + t.premium)} sub={t.loans ? `loans ${inrShort(t.loans)} · approved` : "approved"} />
          <Tile label="Waiting approval" value={inrShort(t.pending)} sub={isManager ? `${t.present} of ${t.people} ${oneDay ? "checked in" : "came in"}` : "entered, not approved yet"} />
        </div>

        {res.isLoading ? <Loading /> : res.error ? <ErrorBox error={res.error} /> : !rows.length ? (
          <Card><Empty title="Nobody to show">People who sell appear here once they are added and switched on in Team.</Empty></Card>
        ) : (
          <>
          <div className="flex flex-col gap-3 lg:hidden">
            {groups.map((g) => (
              <div key={g.branch} className="flex flex-col gap-2">
                {groups.length > 1 && <Label className="px-1">{branchLabel(g.branch) || "No branch"} · {g.rows.length}</Label>}
                {g.rows.map((r) => <PersonCard key={r.user_id} r={r} oneDay={oneDay} />)}
              </div>
            ))}
          </div>
          <Card className="hidden overflow-x-auto lg:block">
            <table className="w-full border-collapse">
              <thead><tr className="[&>th]:whitespace-nowrap [&>th]:border-b [&>th]:border-line [&>th]:px-2.5 [&>th]:py-2.5 [&>th]:text-left [&>th]:label-caps">
                <th className="pl-[18px]">Person</th><th>{oneDay ? "Checked in" : "Days in"}</th><th>Calls</th><th className="!text-right">Picked up</th>
                <th className="!text-right">Meetings</th><th className="!text-right">Proposals</th><th className="!text-right">New SIP</th>
                <th className="!text-right">Lumpsum · premium</th>{loans && <th className="!text-right">Loans</th>}<th className="!text-right">Waiting</th>
                <th className="!text-right">Overdue</th><th className="!text-right">Stuck</th><th className="!text-right pr-[18px]">Next day</th></tr></thead>
              <tbody>
                {groups.map((g) => (
                  <Group key={g.branch} label={groups.length > 1 ? branchLabel(g.branch) || "No branch" : ""} rows={g.rows} oneDay={oneDay} isManager={isManager} loans={loans} />
                ))}
                {groups.length > 1 && <TotalRow label="Whole team" rows={rows} oneDay={oneDay} loans={loans} strong />}
              </tbody>
            </table>
          </Card>
          </>
        )}
        <p className="text-[12px] text-muted">Calls, meetings and money count what each person did in the period. Overdue, stuck and next-day follow-ups are their list as it is now. Money counts only after the owner approves it.</p>
      </div>
      {sharing && <ShareDialog text={reportText(rows, period, branch || undefined)} title={oneDay ? "Day report" : "Share results"} onClose={() => setSharing(false)} />}
    </Page>
  );
}

function Tile({ label, value, sub, bar }: { label: string; value: React.ReactNode; sub: string; bar?: number }) {
  return (
    <Card className="px-4 py-3.5 lg:px-[18px] lg:py-4">
      <Label>{label}</Label>
      <div className="mt-1.5 text-[22px] font-extrabold tracking-tight num lg:text-[26px]">{value}</div>
      <div className="mt-0.5 text-[12px] text-muted">{sub}</div>
      {bar !== undefined && <div className="mt-2 h-1.5 overflow-hidden rounded-md bg-grey-pale"><b className="block h-full rounded-md bg-leaf" style={{ width: `${Math.min(100, bar)}%` }} /></div>}
    </Card>
  );
}

const money = (v: unknown) => (n(v) ? inrShort(n(v)) : <span className="text-muted">—</span>);
const count = (v: unknown, tone?: "bad" | "due") => (n(v) ? <span className={cn("font-semibold", tone === "bad" && "text-bad", tone === "due" && "text-due")}>{n(v)}</span> : <span className="text-muted">0</span>);

function Group({ label, rows, oneDay, isManager, loans }: { label: string; rows: ResultRow[]; oneDay: boolean; isManager: boolean; loans: boolean }) {
  return (
    <>
      {label && <TotalRow label={label} rows={rows} oneDay={oneDay} loans={loans} />}
      {rows.map((r) => {
        const hit = n(r.call_target) > 0 && n(r.calls) >= n(r.call_target);
        return (
          <tr key={r.user_id} className="[&>td]:whitespace-nowrap [&>td]:border-b [&>td]:border-line [&>td]:px-2.5 [&>td]:py-2.5 [&>td]:text-[12.5px]">
            <td className="pl-[18px]">
              <div className="flex items-center gap-2.5">
                <Avatar initials={r.initials} owner={r.role === "owner"} />
                <div>{isManager ? <Link to={`/leads?owner=${r.user_id}`} className="text-[13px] font-bold hover:underline">{r.full_name}</Link> : <b className="text-[13px]">{r.full_name}</b>}
                  <div className="text-[11.5px] text-muted">{[r.title, r.branch && branchLabel(r.branch)].filter(Boolean).join(" · ")}</div></div>
              </div>
            </td>
            <td>{oneDay
              ? (r.check_in_at ? <span>{timeOf(r.check_in_at)}{r.check_out_at ? ` – ${timeOf(r.check_out_at)}` : ""}<span className="block text-[11px] text-muted">{r.place}</span></span> : <Chip tone="red">Not in</Chip>)
              : <span className={cn(n(r.days_present) < n(r.working_days) && "text-due font-semibold")}>{n(r.days_present)} / {n(r.working_days)}</span>}</td>
            <td>
              <div className="num"><b>{n(r.calls)}</b><span className="text-muted"> / {n(r.call_target)}</span></div>
              <div className="mt-1 h-1 w-20 overflow-hidden rounded bg-grey-pale"><b className={cn("block h-full rounded", hit ? "bg-go" : "bg-sky")} style={{ width: `${Math.min(100, pct(n(r.calls), n(r.call_target)))}%` }} /></div>
            </td>
            <td className="text-right num">{n(r.connected)}<span className="text-muted"> · {pct(n(r.connected), n(r.calls))}%</span></td>
            <td className="text-right num">{count(r.meetings_fixed)}</td>
            <td className="text-right num">{count(r.proposals)}</td>
            <td className="text-right num font-semibold text-go">{money(r.sip_per_month)}</td>
            <td className="text-right num font-semibold">{money(n(r.lumpsum) + n(r.premium))}</td>
            {loans && <td className="text-right num">{money(r.loans)}</td>}
            <td className="text-right num">{money(r.pending_amount)}</td>
            <td className="text-right num">{count(r.overdue, "bad")}</td>
            <td className="text-right num">{count(r.stuck, "due")}</td>
            <td className="pr-[18px] text-right num">{count(r.due_next)}</td>
          </tr>
        );
      })}
    </>
  );
}

/** Phone: one card per person. */
function PersonCard({ r, oneDay }: { r: ResultRow; oneDay: boolean }) {
  const hit = n(r.call_target) > 0 && n(r.calls) >= n(r.call_target);
  const cell = (label: string, v: React.ReactNode) => <div><div className="text-[10.5px] font-semibold uppercase tracking-wide text-muted">{label}</div><div className="mt-0.5 text-[14px] font-bold num">{v}</div></div>;
  return (
    <Card className="p-3.5">
      <div className="flex items-center gap-2.5">
        <Avatar initials={r.initials} owner={r.role === "owner"} />
        <div className="min-w-0 flex-1"><b className="block truncate text-[14px]">{r.full_name}</b><span className="block truncate text-[11.5px] text-muted">{[r.title, r.branch && branchLabel(r.branch)].filter(Boolean).join(" · ")}</span></div>
        {oneDay ? (r.check_in_at ? <Chip tone="green">In {timeOf(r.check_in_at)}</Chip> : <Chip tone="red">Not in</Chip>) : <Chip tone="grey">{n(r.days_present)} / {n(r.working_days)} days</Chip>}
      </div>
      <div className="mt-3 flex items-baseline justify-between text-[13px]"><span><b className="text-[16px] num">{n(r.calls)}</b><span className="text-muted"> / {n(r.call_target)} calls</span></span><span className="text-muted">{n(r.connected)} picked up · {pct(n(r.connected), n(r.calls))}%</span></div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded bg-grey-pale"><b className={cn("block h-full rounded", hit ? "bg-go" : "bg-sky")} style={{ width: `${Math.min(100, pct(n(r.calls), n(r.call_target)))}%` }} /></div>
      <div className="mt-3 grid grid-cols-3 gap-x-3 gap-y-2.5">
        {cell("Meetings", n(r.meetings_fixed))}{cell("Proposals", n(r.proposals))}{cell("New SIP", <span className="text-go">{money(r.sip_per_month)}</span>)}
        {cell("Lump · prem", money(n(r.lumpsum) + n(r.premium)))}{cell("Waiting", money(r.pending_amount))}
        {cell("Overdue · stuck", <><span className={cn(n(r.overdue) && "text-bad")}>{n(r.overdue)}</span><span className="text-muted"> · </span><span className={cn(n(r.stuck) && "text-due")}>{n(r.stuck)}</span></>)}
      </div>
    </Card>
  );
}

function TotalRow({ label, rows, oneDay, loans, strong }: { label: string; rows: ResultRow[]; oneDay: boolean; loans: boolean; strong?: boolean }) {
  const t = totals(rows);
  return (
    <tr className={cn("[&>td]:whitespace-nowrap [&>td]:border-b [&>td]:border-line [&>td]:px-2.5 [&>td]:py-2 [&>td]:text-[12px] [&>td]:font-bold", strong ? "bg-sky-pale" : "bg-page")}>
      <td className="pl-[18px] uppercase tracking-wide">{label} <span className="font-medium normal-case tracking-normal text-muted">· {t.people}</span></td>
      <td>{t.present} {oneDay ? "in" : "came in"}</td>
      <td className="num">{t.calls}<span className="font-medium text-muted"> / {t.target}</span></td>
      <td className="text-right num">{t.connected}<span className="font-medium text-muted"> · {pct(t.connected, t.calls)}%</span></td>
      <td className="text-right num">{t.meetings}</td><td className="text-right num">{t.proposals}</td>
      <td className="text-right num text-go">{money(t.sip)}</td><td className="text-right num">{money(t.lumpsum + t.premium)}</td>
      {loans && <td className="text-right num">{money(t.loans)}</td>}<td className="text-right num">{money(t.pending)}</td>
      <td className="text-right num">{t.overdue}</td><td className="text-right num">{t.stuck}</td><td className="pr-[18px] text-right num">{t.due_next}</td>
    </tr>
  );
}

function ShareDialog({ text, title, onClose }: { text: string; title: string; onClose: () => void }) {
  return (
    <Dialog open wide onOpenChange={(o) => !o && onClose()} title={title} sub="Check it, then copy it or open WhatsApp to pick the group. Nothing is sent until you press send in WhatsApp."
      footer={<>
        <Button className="flex-1" onClick={async () => { try { await navigator.clipboard.writeText(text); toast.success("Copied"); } catch { toast.error("Could not copy. Select the text and copy it."); } }}><Copy className="size-4" />Copy</Button>
        <Button className="flex-1" variant="go" onClick={() => window.open(whatsappShareUrl(text), "_blank", "noopener")}><Send className="size-4" />Share on WhatsApp</Button>
      </>}>
      <pre className="max-h-[52vh] overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-page p-3 font-sans text-[12.5px] leading-relaxed">{text}</pre>
    </Dialog>
  );
}
