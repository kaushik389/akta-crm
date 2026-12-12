import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRightLeft, MessageSquare, Pencil, Phone, PhoneMissed, Repeat } from "lucide-react";
import { toast } from "sonner";
import { act, api, type InvestmentRow, type LeadRow } from "@/lib/api";
import { useAuth, useMe } from "@/lib/auth";
import { PAY_METHODS, PRODUCTS, stageLabel } from "@/lib/config";
import { amountText, dateOf, dateTimeOf, daysBetween, duration, inr, shortDate, todayISO, weekdayDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Page } from "@/components/shell";
import { Button, Card, Chip, Dialog, Empty, ErrorBox, Field, Input, Label, Loading, Select, Tag, Textarea } from "@/components/ui";
import { HeatChip, KycChip, ProductTag, StageChip } from "@/components/lead-bits";
import { useCall } from "@/components/call-flow";
import { StageMoveDialog } from "@/components/stage-move";

const JOURNEY = ["new", "talking", "meeting", "proposal", "invested"] as const;
const OUTCOME_LABEL: Record<string, string> = {
  interested: "Interested", meeting_fixed: "Meeting fixed", call_back: "Call back", proposal_sent: "Proposal sent", invested: "Invested",
  not_now: "Not now", no_answer: "No answer", not_interested: "Not interested", wrong_number: "Wrong number",
  note: "Note", import: "From import", enquiry: "Enquiry form",
};

export default function LeadProfile() {
  const id = Number(useParams().id);
  const me = useMe();
  const { isManager } = useAuth();
  const lead = useQuery({ queryKey: ["lead", id], queryFn: () => api.lead(id) });
  const team = useQuery({ queryKey: ["team"], queryFn: api.team });
  const { startCall, logCall, whatsapp } = useCall();
  const [moving, setMoving] = useState(false);
  const [editing, setEditing] = useState(false);

  if (lead.isLoading) return <Page title="Lead"><Loading /></Page>;
  if (lead.error || !lead.data) return <Page title="Lead"><ErrorBox error={lead.error ?? new Error("This lead is not in your list.")} /></Page>;
  const l = lead.data;
  const canWrite = isManager || l.owner_id === me.id;
  const names = Object.fromEntries((team.data ?? []).map((p) => [p.id, p.full_name]));
  const target = { id: l.id, name: l.name, heat: l.heat, stage: l.stage };

  return (
    <Page title={l.name} search={false}
      extra={<><Link to="/leads" className="text-muted hover:text-ink">Leads ›</Link><HeatChip heat={l.heat} /><StageChip stage={l.stage} /></>}
      actions={me.role !== "ops" && canWrite && <div className="flex w-full gap-2 lg:w-auto">
        <Button onClick={() => whatsapp(l.id)} className="text-[#1E9E5A]"><MessageSquare className="size-4" /><span className="hidden sm:inline">WhatsApp</span></Button>
        <Button onClick={() => setMoving(true)}><ArrowRightLeft className="size-4" /><span className="hidden sm:inline">Move stage</span></Button>
        <Button onClick={() => logCall(target)} className="hidden 2xl:inline-flex">Log a call</Button>
        <Button variant="go" className="ml-auto lg:ml-0" onClick={() => startCall(target)}><Phone className="size-4 fill-white stroke-none" />Call {l.phone_last4 ? `••••• ${l.phone_last4}` : ""}</Button>
      </div>}>
      <div className="mb-3 flex flex-wrap items-center gap-2 md:hidden"><HeatChip heat={l.heat} /><StageChip stage={l.stage} /></div>
      <div className="grid gap-[18px] xl:grid-cols-[300px_1fr_330px]">
        <div className="flex flex-col gap-3.5">
          <Journey lead={l} />
          <Card className="p-4">
            <div className="mb-2 flex items-center"><Label>Profile</Label>
              {canWrite && <button className="ml-auto rounded-md p-1 text-muted hover:bg-grey-pale hover:text-ink" onClick={() => setEditing(true)} aria-label="Edit profile"><Pencil className="size-3.5" /></button>}
            </div>
            <dl className="grid grid-cols-[96px_1fr] gap-x-2 gap-y-2 text-[12.5px]">
              <dt className="text-muted">Job</dt><dd>{l.occupation || "—"}</dd>
              <dt className="text-muted">City</dt><dd>{l.city || "—"}</dd>
              <dt className="text-muted">Interested in</dt><dd className="flex flex-wrap gap-1">{l.products_interest.length ? l.products_interest.map((p) => <ProductTag key={p} code={p} />) : "—"}</dd>
              <dt className="text-muted">Risk profile</dt><dd>{l.risk_profile ? <Chip tone="amber">{l.risk_profile}</Chip> : "Not set"}</dd>
              <dt className="text-muted">KYC</dt><dd><KycEdit lead={l} canEdit={canWrite || me.role === "ops"} /></dd>
              <dt className="text-muted">Mobile</dt><dd className="num">{l.phone_last4 ? `••••• ${l.phone_last4}` : "—"}</dd>
              <dt className="text-muted">Source</dt><dd>{l.source}</dd>
              <dt className="text-muted">Owner</dt><dd><OwnerEdit lead={l} canEdit={isManager} /></dd>
              <dt className="text-muted">Added</dt><dd>{dateOf(l.created_at)}{l.batch ? ` · ${l.batch}` : ""}</dd>
            </dl>
          </Card>
        </div>

        <Activity lead={l} names={names} canWrite={canWrite} />

        <div className="flex flex-col gap-3.5">
          <NextStep lead={l} canWrite={canWrite} />
          <Money lead={l} canWrite={canWrite && me.role !== "ops"} />
        </div>
      </div>
      {moving && <StageMoveDialog lead={l} onClose={() => setMoving(false)} />}
      {editing && <EditLead lead={l} onClose={() => setEditing(false)} />}
    </Page>
  );
}

function Journey({ lead: l }: { lead: LeadRow }) {
  const at = JOURNEY.indexOf(l.stage as (typeof JOURNEY)[number]);
  return (
    <Card className="p-4">
      <Label>Journey</Label>
      {l.stage === "not_now" || l.stage === "lost" ? (
        <div className="mt-2.5 text-[13px]"><StageChip stage={l.stage} /> <span className="ml-1 text-muted">{l.stage === "not_now" ? `Try again ${shortDate(l.next_step_at)}` : `since ${dateOf(l.stage_changed_at)}`}</span></div>
      ) : (<>
        <div className="mb-1.5 mt-3 flex gap-1">
          {JOURNEY.map((s, i) => <span key={s} className={cn("h-1.5 flex-1 rounded", i < at ? "bg-go" : i === at ? (s === "invested" ? "bg-go" : "bg-sky") : "bg-grey-pale")} />)}
        </div>
        <div className="flex justify-between text-[10.5px] text-muted">{JOURNEY.map((s) => <span key={s} className={cn(s === l.stage && "font-bold text-ink")}>{stageLabel(s)}</span>)}</div>
      </>)}
    </Card>
  );
}

function KycEdit({ lead: l, canEdit }: { lead: LeadRow; canEdit: boolean }) {
  const qc = useQueryClient();
  if (!canEdit) return <KycChip status={l.kyc_status} />;
  return (
    <Select value={l.kyc_status} className="h-8 w-auto rounded-lg py-0 text-[12px]" aria-label="KYC status"
      onChange={async (e) => { try { await act.setKyc(l.id, e.target.value); await qc.invalidateQueries(); toast.success("KYC updated"); } catch (err) { toast.error((err as Error).message); } }}>
      <option value="unknown">Not checked</option><option value="pending">Pending</option><option value="verified">✓ Verified</option>
    </Select>
  );
}

function OwnerEdit({ lead: l, canEdit }: { lead: LeadRow; canEdit: boolean }) {
  const qc = useQueryClient();
  const team = useQuery({ queryKey: ["team"], queryFn: api.team, enabled: canEdit });
  if (!canEdit) return <>{l.owner_name ?? "No owner"}</>;
  return (
    <Select value={l.owner_id ?? ""} className="h-8 w-auto rounded-lg py-0 text-[12px]" aria-label="Owner"
      onChange={async (e) => { try { await act.reassign(l.id, e.target.value); await qc.invalidateQueries(); toast.success("Lead reassigned"); } catch (err) { toast.error((err as Error).message); } }}>
      {!l.owner_id && <option value="">No owner</option>}
      {team.data?.filter((p) => p.is_active && p.role !== "ops").map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
    </Select>
  );
}

function NextStep({ lead: l, canWrite }: { lead: LeadRow; canWrite: boolean }) {
  const qc = useQueryClient();
  const [edit, setEdit] = useState(false);
  const [text, setText] = useState(l.next_step);
  const [date, setDate] = useState(l.next_step_at ?? "");
  const [busy, setBusy] = useState(false);
  const late = l.next_step_at ? daysBetween(l.next_step_at, todayISO()) : 0;
  const closed = l.stage === "invested" || l.stage === "lost";
  return (
    <Card className={cn("p-4", l.overdue && "border-l-[3px] border-l-bad")}>
      <div className="flex items-center"><Label>Next step</Label>
        {canWrite && !edit && !closed && <button className="ml-auto text-[12px] font-semibold text-sky-ink hover:underline" onClick={() => setEdit(true)}>Change</button>}
      </div>
      {edit ? (
        <div className="mt-2.5 flex flex-col gap-2">
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Send SIP mandate link" maxLength={120} />
          <Input type="date" value={date} min={todayISO()} onChange={(e) => setDate(e.target.value)} />
          <div className="flex gap-2">
            <Button size="sm" variant="primary" busy={busy} onClick={async () => {
              setBusy(true);
              try { await act.updateLead(l.id, { next_step: text, next_step_at: date }); await qc.invalidateQueries(); setEdit(false); toast.success("Next step saved"); }
              catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
            }}>Save</Button>
            <Button size="sm" variant="ghost" onClick={() => setEdit(false)}>Cancel</Button>
          </div>
        </div>
      ) : l.next_step || l.next_step_at ? (<>
        <div className="mt-1.5 text-[14px] font-bold">{l.next_step || "Call"}</div>
        {l.next_step_at && <div className={cn("mt-0.5 font-semibold", late > 0 ? "text-bad" : late === 0 ? "text-due" : "text-muted")}>
          {late > 0 ? `Was due ${shortDate(l.next_step_at)} · overdue ${late} day${late > 1 ? "s" : ""}` : late === 0 ? "Due today" : weekdayDate(l.next_step_at)}</div>}
        <div className="mt-1.5 text-[11.5px] text-muted">Set by a person · an AI suggestion never overwrites it</div>
      </>) : <div className="mt-1.5 text-muted">{closed ? "None needed." : "No next step yet. Add one so this lead shows up in Today."}</div>}
    </Card>
  );
}

function Money({ lead: l, canWrite }: { lead: LeadRow; canWrite: boolean }) {
  const inv = useQuery({ queryKey: ["lead-inv", l.id], queryFn: () => api.leadInvestments(l.id) });
  const entries = useQuery({ queryKey: ["lead-entries", l.id], queryFn: () => api.leadEntries(l.id) });
  const [recording, setRecording] = useState<InvestmentRow | null>(null);
  if (!inv.data?.length) return (
    <Card className="p-4"><Label>Investments</Label><div className="mt-1.5 text-muted">None yet. Moving to Proposal records the product and amount.</div></Card>
  );
  return (
    <Card className="p-4">
      <Label>Investments</Label>
      <div className="mt-2 flex flex-col">
        {inv.data.map((i) => (
          <div key={i.id} className="border-t border-dashed border-line py-2.5 first:border-t-0">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1"><b>{i.product_name}</b>{i.provider && <span className="ml-1.5 text-[12px] text-muted">· {i.provider}</span>}<div className="text-[12px] text-muted">Proposed {amountText(i.amount, i.kind)}{i.custom_amount ? " · custom amount" : ""}</div></div>
              <Chip tone={i.status === "won" ? "green" : i.status === "lost" ? "red" : "amber"}>{i.status === "won" ? "Invested" : i.status === "lost" ? "Closed" : "Open"}</Chip>
            </div>
            {entries.data?.filter((e) => e.investment_id === i.id).map((e) => (
              <div key={e.id} className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]">
                <span className="whitespace-nowrap num font-semibold">{inr(e.amount)}</span><span className="mr-auto whitespace-nowrap text-muted">{shortDate(e.done_on)}{e.method ? ` · ${e.method}` : ""}</span>
                {e.status !== "rejected" && <Chip tone={e.process_status === "done" ? "green" : e.process_status === "problem" ? "red" : "amber"} title={e.process_note || undefined}>
                  {e.process_status === "done" ? `Processed${e.process_ref ? ` · ${e.process_ref}` : ""}` : e.process_status === "problem" ? `Problem: ${e.process_note}` : "With back office"}</Chip>}
                <Chip tone={e.status === "approved" ? "green" : e.status === "pending" ? "sky" : "red"}>{e.status === "pending" ? "Waiting approval" : e.status === "approved" ? "Approved" : "Rejected"}</Chip>
              </div>
            ))}
            {canWrite && i.status !== "lost" && <button className="mt-2 text-[12px] font-semibold text-go hover:underline" onClick={() => setRecording(i)}>+ Record money received</button>}
          </div>
        ))}
      </div>
      {recording && <RecordEntry inv={recording} onClose={() => setRecording(null)} />}
    </Card>
  );
}

function RecordEntry({ inv, onClose }: { inv: InvestmentRow; onClose: () => void }) {
  const qc = useQueryClient();
  const me = useMe();
  const [amount, setAmount] = useState(String(inv.kind === "sip" ? inv.amount : ""));
  const [on, setOn] = useState(todayISO());
  const [method, setMethod] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Record money received" sub={`${inv.product_name} · ${inv.lead_name}`}
      footer={<><Button className="flex-1" onClick={onClose}>Cancel</Button><Button className="flex-1" variant="go" busy={busy} onClick={async () => {
        setErr(null);
        if (!(Number(amount) > 0)) return setErr("Enter the amount.");
        if (on > todayISO()) return setErr("The date cannot be in the future.");
        setBusy(true);
        try { const r = await act.recordEntry(inv.id, { amount: Number(amount), done_on: on, method, note }); await qc.invalidateQueries();
              toast.success(r.status === "pending" ? "Recorded. Waiting for the owner's approval." : "Recorded and approved"); onClose(); }
        catch (e) { setErr((e as Error).message); setBusy(false); }
      }}>Save</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount"><Input inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} /></Field>
        <Field label="Date"><Input type="date" value={on} max={todayISO()} onChange={(e) => setOn(e.target.value)} /></Field>
        <Field label="How" className="col-span-2"><Select value={method} onChange={(e) => setMethod(e.target.value)}><option value="">Pick…</option>{PAY_METHODS.map((m) => <option key={m}>{m}</option>)}</Select></Field>
        <Field label="Note (optional)" className="col-span-2"><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="e.g. Folio number, cheque number" /></Field>
        {!me.can_approve && <div className="col-span-2 text-[12px] text-muted">It counts in the totals once the owner approves it.</div>}
        {err && <div className="col-span-2 rounded-lg bg-bad-pale px-3 py-2 text-[12.5px] font-medium text-bad">{err}</div>}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- activity: notes, calls and stage moves, newest first
function Activity({ lead: l, names, canWrite }: { lead: LeadRow; names: Record<string, string>; canWrite: boolean }) {
  const qc = useQueryClient();
  const notes = useQuery({ queryKey: ["notes", l.id], queryFn: () => api.notes(l.id) });
  const calls = useQuery({ queryKey: ["calls", l.id], queryFn: () => api.calls(l.id) });
  const hist = useQuery({ queryKey: ["history", l.id], queryFn: () => api.history(l.id) });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  const items = useMemo(() => {
    const out: { key: string; at: string; icon: React.ReactNode; title: React.ReactNode; meta: string; body?: string; tags?: string[] }[] = [];
    const noteByCall = new Map((notes.data ?? []).filter((n) => n.call_id).map((n) => [n.call_id!, n]));
    for (const c of calls.data ?? []) {
      const n = noteByCall.get(c.id);
      out.push({ key: "c" + c.id, at: c.at, icon: c.connected ? <Phone className="size-3.5" /> : <PhoneMissed className="size-3.5" />,
        title: <>{c.connected ? "Call" : "Call · no answer"}{c.outcome && c.outcome !== "no_answer" ? ` · ${OUTCOME_LABEL[c.outcome] ?? c.outcome}` : ""}</>,
        meta: [dateTimeOf(c.at), c.seconds ? duration(c.seconds) : "", names[c.user_id ?? ""] ?? ""].filter(Boolean).join(" · "),
        body: n?.note || c.summary, tags: n?.tags });
    }
    for (const n of notes.data ?? []) {
      if (n.call_id) continue;
      out.push({ key: "n" + n.id, at: n.created_at, icon: <MessageSquare className="size-3.5" />, title: OUTCOME_LABEL[n.outcome] ?? "Note",
        meta: [dateTimeOf(n.created_at), names[n.by_user ?? ""] ?? ""].filter(Boolean).join(" · "), body: n.note, tags: n.tags });
    }
    for (const h of hist.data ?? [])
      out.push({ key: "h" + h.id, at: h.at, icon: <Repeat className="size-3.5" />, title: <>Moved to <b>{stageLabel(h.stage)}</b></>,
        meta: [dateTimeOf(h.at), names[h.by_user ?? ""] ?? ""].filter(Boolean).join(" · "), body: h.note });
    return out.sort((a, b) => b.at.localeCompare(a.at));
  }, [notes.data, calls.data, hist.data, names]);

  return (
    <Card className="flex min-w-0 flex-col p-[18px]">
      <b className="text-[15px]">Activity</b>
      {canWrite && (
        <div className="mt-3 flex flex-col gap-2">
          <Textarea placeholder="Add a note (a meeting, a WhatsApp chat, what the family said…)" value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} />
          {text.trim() && <Button size="sm" variant="primary" className="self-end" busy={busy} onClick={async () => {
            setBusy(true);
            try { await act.addNote(l.id, text); setText(""); await qc.invalidateQueries({ queryKey: ["notes", l.id] }); }
            catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
          }}>Add note</Button>}
        </div>
      )}
      <div className="mt-4 flex flex-col">
        {!items.length && <Empty title="Nothing yet">Calls, notes and stage moves will show here.</Empty>}
        {items.map((it) => (
          <div key={it.key} className="relative flex gap-3 pb-4 last:pb-0">
            <div className="grid size-7 flex-none place-items-center rounded-full bg-page text-navy-3">{it.icon}</div>
            <div className="min-w-0 flex-1 pt-0.5">
              <div className="text-[13px] font-semibold">{it.title}</div>
              <div className="text-[11.5px] text-muted">{it.meta}</div>
              {it.body && <p className="mt-1.5 whitespace-pre-wrap rounded-[10px] bg-page px-3 py-2 text-[12.5px] leading-relaxed">{it.body}</p>}
              {!!it.tags?.length && <div className="mt-1.5 flex flex-wrap gap-1">{it.tags.map((t) => <Chip key={t} tone="navy">{t}</Chip>)}</div>}
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}

function EditLead({ lead: l, onClose }: { lead: LeadRow; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ name: l.name, city: l.city, occupation: l.occupation, heat: l.heat ?? "", risk_profile: l.risk_profile });
  const [prods, setProds] = useState(l.products_interest);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const up = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Edit profile"
      footer={<><Button className="flex-1" onClick={onClose}>Cancel</Button><Button className="flex-1" variant="primary" busy={busy} onClick={async () => {
        setErr(null); setBusy(true);
        try { await act.updateLead(l.id, { ...f, products: prods }); await qc.invalidateQueries(); toast.success("Saved"); onClose(); }
        catch (e) { setErr((e as Error).message); setBusy(false); }
      }}>Save</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name" className="col-span-2"><Input value={f.name} onChange={up("name")} maxLength={80} /></Field>
        <Field label="City / area"><Input value={f.city} onChange={up("city")} maxLength={60} /></Field>
        <Field label="Job / business"><Input value={f.occupation} onChange={up("occupation")} maxLength={60} /></Field>
        <Field label="Heat"><Select value={f.heat} onChange={up("heat")}><option value="">Not set</option><option value="hot">Hot</option><option value="warm">Warm</option><option value="cold">Cold</option></Select></Field>
        <Field label="Risk profile"><Select value={f.risk_profile} onChange={up("risk_profile")}>
          <option value="">Not set</option>{["Conservative", "Moderately conservative", "Moderate", "Moderately high", "Aggressive"].map((r) => <option key={r}>{r}</option>)}
        </Select></Field>
        <div className="col-span-2"><div className="mb-1.5 text-[12px] font-semibold">Interested in</div>
          <div className="flex flex-wrap gap-1.5">{PRODUCTS.map((p) => <Tag key={p.code} on={prods.includes(p.code)} onClick={() => setProds((x) => x.includes(p.code) ? x.filter((y) => y !== p.code) : [...x, p.code])}>{p.tag}</Tag>)}</div>
        </div>
        <div className="col-span-2 text-[11.5px] text-muted">The mobile number is kept private: it is never shown or changed on screen.</div>
        {err && <div className="col-span-2 rounded-lg bg-bad-pale px-3 py-2 text-[12.5px] font-medium text-bad">{err}</div>}
      </div>
    </Dialog>
  );
}

