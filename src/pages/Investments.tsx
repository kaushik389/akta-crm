import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { act, api, type EntryRow } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { BRANCHES, branchLabel, cfg, productTag } from "@/lib/config";
import { amountText, inr, inrShort, perUnit, shortDate, todayISO } from "@/lib/format";
import { Page } from "@/components/shell";
import { Button, Card, Chip, Dialog, Empty, ErrorBox, Field, Input, Label, Loading, Seg, Select, Textarea } from "@/components/ui";
import { ProductTag } from "@/components/lead-bits";

type Tab = "process" | "approve" | "money" | "all";
type Branched = { owner_branch: string };

export default function Investments() {
  const me = useMe();
  const ops = me.role === "ops";
  const manager = me.role === "owner" || me.role === "admin";
  const [sp, setSp] = useSearchParams();
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const branch = manager ? sp.get("branch") ?? "" : "";
  const money = useQuery({ queryKey: ["money", month, branch], queryFn: () => api.money(month + "-01", branch), enabled: !ops });
  const pending = useQuery({ queryKey: ["entries", "pending"], queryFn: () => api.entries("pending"), enabled: !ops });
  const process = useQuery({ queryKey: ["entries", "process"], queryFn: api.toProcess });
  const inBranch = <T extends Branched>(rows?: T[]) => (branch && rows ? rows.filter((r) => r.owner_branch === branch) : rows);
  const pend = inBranch(pending.data);
  const proc = inBranch(process.data);
  const problems = proc?.filter((e) => e.process_status === "problem").length ?? 0;
  const tab = (sp.get("tab") as Tab) ?? (ops ? "process" : me.can_approve && pend?.length ? "approve" : !manager && problems ? "process" : "money");
  const setParam = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const m = money.data;
  const goal = cfg.sales.monthlyGoal;

  return (
    <Page title="Investments" extra={<span className="text-muted">{ops ? "Process what sales entered: done with the reference number, or flag a problem." : "Money counts only after the owner approves it."}</span>}>
      <div className="flex flex-col gap-4">
        {!ops && <>
          <div className="flex flex-wrap items-center gap-3">
            <Field label="" className="w-auto"><Input type="month" value={month} max={todayISO().slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} className="h-[34px] w-[170px]" aria-label="Month" /></Field>
            {manager && BRANCHES.length > 1 && (
              <Select value={branch} onChange={(e) => setParam("branch", e.target.value)} aria-label="Branch" className="h-[34px] w-auto rounded-lg py-0 pl-3 text-[12.5px] font-medium">
                <option value="">Branch: All</option>{BRANCHES.map((b) => <option key={b} value={b}>{branchLabel(b)}</option>)}
              </Select>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Tile label="New SIP book" value={<span className="text-go">{inrShort(m?.sip_per_month)}</span>} sub={`per month · ${m?.sip_count ?? 0} SIP${m?.sip_count === 1 ? "" : "s"} · goal ${inrShort(goal.newSipPerMonth)}`} pct={m ? (m.sip_per_month / goal.newSipPerMonth) * 100 : 0} />
            <Tile label="Lumpsum · PMS · AIF · SIF" value={inrShort(m?.lumpsum)} sub={`goal ${inrShort(goal.lumpsum)}`} pct={m ? (m.lumpsum / goal.lumpsum) * 100 : 0} />
            <Tile label="Insurance premium" value={inrShort(m?.premium)} sub={`goal ${inrShort(goal.premium)}`} pct={m ? (m.premium / goal.premium) * 100 : 0} />
            <Tile label="Loans disbursed" value={inrShort(m?.loans)} sub={goal.loans ? `goal ${inrShort(goal.loans)}` : "not counted as investment"} pct={m && goal.loans ? (m.loans / goal.loans) * 100 : 0} />
            <Card className="border-sky-line bg-sky-pale px-[18px] py-4">
              <Label className="text-sky-ink">{me.can_approve ? "Needs your approval" : "Waiting for approval"}</Label>
              <div className="mt-1.5 text-[28px] font-extrabold num">{pend?.length ?? "–"}</div>
              <div className="text-[12px] text-muted">{inr((pend ?? []).reduce((a, e) => a + Number(e.amount), 0))} in total</div>
            </Card>
          </div>
          {m && Object.keys(m.by_product).length > 0 && (
            <div className="flex flex-wrap gap-2">{Object.entries(m.by_product).map(([c, v]) => <Chip key={c} tone="navy">{productTag(c)} · {inrShort(v)}</Chip>)}</div>
          )}
        </>}

        <Seg value={tab} onChange={(v) => setParam("tab", v)}
          options={[{ value: "process" as Tab, label: <>{ops ? "To process" : "Back office"}{proc?.length ? ` (${proc.length})` : ""}</> },
                    ...(ops ? [] : [{ value: "approve" as Tab, label: <>{me.can_approve ? "Needs approval" : "Waiting approval"}{pend?.length ? ` (${pend.length})` : ""}</> }]),
                    { value: "money" as Tab, label: ops ? "All entries" : "Money received" }, { value: "all" as Tab, label: "All proposals" }]} />
        {tab === "process" ? <ProcessList rows={proc} loading={process.isLoading} error={process.error} canProcess={ops || manager} />
          : tab === "approve" && !ops ? <Approvals rows={pend} loading={pending.isLoading} error={pending.error} canApprove={me.can_approve} />
          : tab === "all" ? <AllInvestments branch={branch} /> : <MoneyList branch={branch} />}
      </div>
    </Page>
  );
}

/** The back office's state for one entry, as a chip. */
function ProcessChip({ e }: { e: EntryRow }) {
  if (e.status === "rejected") return <span className="text-muted">—</span>;
  if (e.process_status === "done") return <Chip tone="green" title={e.processed_by_name ? `by ${e.processed_by_name}` : undefined}>Processed{e.process_ref ? ` · ${e.process_ref}` : ""}</Chip>;
  if (e.process_status === "problem") return <Chip tone="red" title={e.process_note}>Problem</Chip>;
  return <Chip tone="amber">With back office</Chip>;
}

function ProcessList({ rows, loading, error, canProcess }: { rows?: EntryRow[]; loading: boolean; error: unknown; canProcess: boolean }) {
  const [open, setOpen] = useState<{ entry: EntryRow; mode: "done" | "problem" } | null>(null);
  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  if (!rows?.length) return <Card><Empty icon={<CheckCircle2 className="size-8 text-go" />} title="Nothing to process">
    {canProcess ? "When sales record money received, it appears here for the back office." : "Your entries are all processed by the back office."}</Empty></Card>;
  return (
    <Card className="overflow-hidden">
      {rows.map((e) => (
        <div key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-[18px] py-3.5 first:border-t-0">
          <div className="min-w-[200px] flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Link to={`/leads/${e.lead_id}`} className="text-[14px] font-bold hover:underline">{e.lead_name}</Link><ProductTag code={e.product_code} />
              {e.process_status === "problem" ? <Chip tone="red">Problem</Chip> : <Chip tone="amber">To do</Chip>}
              {e.status === "approved" && <Chip tone="green">Owner approved</Chip>}
            </div>
            <div className="mt-0.5 text-[12.5px] text-muted">{shortDate(e.done_on)}{e.method ? ` · ${e.method}` : ""} · entered by {e.recorded_by_name ?? "—"}{e.owner_branch ? ` · ${branchLabel(e.owner_branch)}` : ""}{e.note ? ` · “${e.note}”` : ""}</div>
            {e.process_status === "problem" && <div className="mt-1 text-[12.5px] font-medium text-bad">Back office: {e.process_note}{e.processed_by_name ? ` (${e.processed_by_name})` : ""}{!canProcess ? " · fix it and tell the back office" : ""}</div>}
          </div>
          <div className="text-right"><div className="text-[16px] font-extrabold num">{inr(e.amount)}</div><div className="text-[11.5px] text-muted">{e.product_name}{perUnit(e.kind)}{e.provider ? ` · ${e.provider}` : ""}</div></div>
          {canProcess && (
            <div className="flex w-full gap-2 sm:w-auto">
              <Button variant="danger" size="sm" className="flex-1 sm:flex-none" onClick={() => setOpen({ entry: e, mode: "problem" })}>Problem</Button>
              <Button variant="go" size="sm" className="flex-1 sm:flex-none" onClick={() => setOpen({ entry: e, mode: "done" })}>Done</Button>
            </div>
          )}
        </div>
      ))}
      {open && <ProcessDialog {...open} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function ProcessDialog({ entry, mode, onClose }: { entry: EntryRow; mode: "done" | "problem"; onClose: () => void }) {
  const qc = useQueryClient();
  const [ref, setRef] = useState("");
  const [note, setNote] = useState(mode === "problem" ? entry.process_note : "");
  const [busy, setBusy] = useState(false);
  const ready = mode === "done" ? ref.trim() !== "" : note.trim() !== "";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={mode === "done" ? "Mark as processed" : "Flag a problem"}
      sub={`${entry.lead_name} · ${entry.product_name} · ${inr(entry.amount)} · entered by ${entry.recorded_by_name ?? "—"}`}
      footer={<><Button className="flex-1" onClick={onClose}>Cancel</Button><Button className="flex-1" variant={mode === "done" ? "go" : "danger"} busy={busy} disabled={!ready} onClick={async () => {
        setBusy(true);
        try { await act.processEntry(entry.id, { status: mode, ref, note }); await qc.invalidateQueries();
              toast.success(mode === "done" ? `Processed: ${entry.lead_name}` : `Sent back to ${entry.recorded_by_name ?? "sales"}`); onClose(); }
        catch (e) { toast.error((e as Error).message); setBusy(false); }
      }}>{mode === "done" ? "Mark processed" : "Flag problem"}</Button></>}>
      {mode === "done" ? <>
        <Field label="Reference number"><Input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={60} placeholder="Folio, application or policy no." autoFocus /></Field>
        <Field label="Note (optional)" className="mt-3"><Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="e.g. Submitted on BSE StAR MF" /></Field>
      </> : <Field label="What is wrong? (the person who entered it will see this)"><Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="e.g. Cheque signature does not match, PAN copy missing" autoFocus /></Field>}
    </Dialog>
  );
}

function Tile({ label, value, sub, pct }: { label: string; value: React.ReactNode; sub: string; pct: number }) {
  return (
    <Card className="px-[18px] py-4">
      <Label>{label}</Label>
      <div className="mt-1.5 text-[24px] font-extrabold tracking-tight num lg:text-[28px]">{value}</div>
      <div className="mt-0.5 text-[12px] text-muted">{sub}</div>
      <div className="mt-2.5 h-1.5 overflow-hidden rounded-md bg-grey-pale"><b className="block h-full rounded-md bg-leaf" style={{ width: `${Math.min(100, pct)}%` }} /></div>
    </Card>
  );
}

function Approvals({ rows, loading, error, canApprove }: { rows?: EntryRow[]; loading: boolean; error: unknown; canApprove: boolean }) {
  const qc = useQueryClient();
  const [rejecting, setRejecting] = useState<EntryRow | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  if (loading) return <Loading />;
  if (error) return <ErrorBox error={error} />;
  if (!rows?.length) return <Card><Empty icon={<CheckCircle2 className="size-8 text-go" />} title="Nothing waiting">Investments recorded by the team appear here until approved.</Empty></Card>;
  return (
    <Card className="overflow-hidden">
      {rows.map((e) => (
        <div key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-[18px] py-3.5 first:border-t-0">
          <div className="min-w-[200px] flex-1">
            <div className="flex flex-wrap items-center gap-2"><Link to={`/leads/${e.lead_id}`} className="text-[14px] font-bold hover:underline">{e.lead_name}</Link><ProductTag code={e.product_code} /></div>
            <div className="mt-0.5 text-[12.5px] text-muted">{shortDate(e.done_on)}{e.method ? ` · ${e.method}` : ""} · recorded by {e.recorded_by_name ?? "—"}{e.note ? ` · “${e.note}”` : ""}</div>
          </div>
          <ProcessChip e={e} />
          <div className="text-right"><div className="text-[16px] font-extrabold num">{inr(e.amount)}</div><div className="text-[11.5px] text-muted">{e.product_name}{perUnit(e.kind)}{e.provider ? ` · ${e.provider}` : ""}</div></div>
          {canApprove ? (
            <div className="flex w-full gap-2 sm:w-auto">
              <Button variant="danger" size="sm" className="flex-1 sm:flex-none" onClick={() => setRejecting(e)}>Reject</Button>
              <Button variant="go" size="sm" className="flex-1 sm:flex-none" busy={busy === e.id} onClick={async () => {
                setBusy(e.id);
                try { await act.decideEntry(e.id, true); await qc.invalidateQueries(); toast.success(`Approved ${inr(e.amount)} for ${e.lead_name}`); }
                catch (err) { toast.error((err as Error).message); } finally { setBusy(null); }
              }}>Approve</Button>
            </div>
          ) : <Chip tone="sky">Waiting for the owner</Chip>}
        </div>
      ))}
      {rejecting && <Reject entry={rejecting} onClose={() => setRejecting(null)} />}
    </Card>
  );
}

function Reject({ entry, onClose }: { entry: EntryRow; onClose: () => void }) {
  const qc = useQueryClient();
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Reject ${inr(entry.amount)}?`} sub={`${entry.lead_name} · ${entry.product_name}. The lead goes back to Proposal unless other approved money exists.`}
      footer={<><Button className="flex-1" onClick={onClose}>Cancel</Button><Button className="flex-1" variant="danger" busy={busy} disabled={!why.trim()} onClick={async () => {
        setBusy(true);
        try { await act.decideEntry(entry.id, false, why); await qc.invalidateQueries(); toast.success("Rejected"); onClose(); }
        catch (e) { toast.error((e as Error).message); setBusy(false); }
      }}>Reject</Button></>}>
      <Field label="Why? (the person who recorded it will see this)"><Textarea value={why} onChange={(e) => setWhy(e.target.value)} maxLength={300} placeholder="e.g. Mandate not registered yet" autoFocus /></Field>
    </Dialog>
  );
}

function MoneyList({ branch }: { branch: string }) {
  const entries = useQuery({ queryKey: ["entries", "all"], queryFn: () => api.entries() });
  if (entries.isLoading) return <Loading />;
  if (entries.error) return <ErrorBox error={entries.error} />;
  const rows = branch ? entries.data?.filter((e) => e.owner_branch === branch) : entries.data;
  if (!rows?.length) return <Card><Empty title="No money recorded yet">Use “Invested” after a call, or “Record money received” on a lead.</Empty></Card>;
  return (
    <Card className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead><tr className="[&>th]:whitespace-nowrap [&>th]:border-b [&>th]:border-line [&>th]:px-2.5 [&>th]:py-2.5 [&>th]:text-left [&>th]:label-caps">
          <th className="pl-[18px]">Date</th><th>Lead</th><th>Product</th><th className="!text-right">Amount</th><th>How</th><th>Entered by</th><th>Back office</th><th>Owner</th></tr></thead>
        <tbody>{rows.map((e) => (
          <tr key={e.id} className="[&>td]:whitespace-nowrap [&>td]:border-b [&>td]:border-line [&>td]:px-2.5 [&>td]:py-2.5 [&>td]:text-[12.5px]">
            <td className="pl-[18px] num">{shortDate(e.done_on)}</td>
            <td><Link to={`/leads/${e.lead_id}`} className="font-semibold hover:underline">{e.lead_name}</Link></td>
            <td><ProductTag code={e.product_code} /></td>
            <td className="text-right font-bold num">{inr(e.amount)}<span className="font-normal text-muted">{perUnit(e.kind)}</span></td>
            <td className="text-muted">{e.method || "—"}</td>
            <td className="text-muted">{e.recorded_by_name}</td>
            <td><ProcessChip e={e} /></td>
            <td><Chip tone={e.status === "approved" ? "green" : e.status === "pending" ? "sky" : "red"} title={e.reason || undefined}>{e.status === "approved" ? "Approved" : e.status === "pending" ? "Waiting" : `Rejected${e.reason ? `: ${e.reason}` : ""}`}</Chip></td>
          </tr>))}</tbody>
      </table>
    </Card>
  );
}

function AllInvestments({ branch }: { branch: string }) {
  const inv = useQuery({ queryKey: ["investments"], queryFn: api.investments });
  if (inv.isLoading) return <Loading />;
  if (inv.error) return <ErrorBox error={inv.error} />;
  const rows = branch ? inv.data?.filter((i) => i.owner_branch === branch) : inv.data;
  if (!rows?.length) return <Card><Empty title="No proposals yet">Moving a lead to Proposal records the product and amount.</Empty></Card>;
  return (
    <Card className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead><tr className="[&>th]:whitespace-nowrap [&>th]:border-b [&>th]:border-line [&>th]:px-2.5 [&>th]:py-2.5 [&>th]:text-left [&>th]:label-caps">
          <th className="pl-[18px]">Lead</th><th>Product</th><th>Proposed</th><th className="!text-right">Approved</th><th className="!text-right">Waiting</th><th>Status</th></tr></thead>
        <tbody>{rows.map((i) => (
          <tr key={i.id} className="[&>td]:whitespace-nowrap [&>td]:border-b [&>td]:border-line [&>td]:px-2.5 [&>td]:py-2.5 [&>td]:text-[12.5px]">
            <td className="pl-[18px]"><Link to={`/leads/${i.lead_id}`} className="font-semibold hover:underline">{i.lead_name}</Link></td>
            <td><ProductTag code={i.product_code} /></td>
            <td>{amountText(i.amount, i.kind)}{i.custom_amount && <Chip tone="amber" className="ml-1.5">Custom</Chip>}</td>
            <td className="text-right font-bold text-go num">{Number(i.approved_total) ? inr(i.approved_total) : "—"}</td>
            <td className="text-right num">{Number(i.pending_total) ? inr(i.pending_total) : "—"}</td>
            <td><Chip tone={i.status === "won" ? "green" : i.status === "lost" ? "red" : "amber"}>{i.status === "won" ? "Invested" : i.status === "lost" ? "Closed" : "Open"}</Chip></td>
          </tr>))}</tbody>
      </table>
    </Card>
  );
}
