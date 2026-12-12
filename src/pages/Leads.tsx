import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { DndContext, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { Plus, Search, Upload, Users } from "lucide-react";
import { toast } from "sonner";
import { act, api, q, type LeadRow, type Profile } from "@/lib/api";
import { useAuth, useMe } from "@/lib/auth";
import { BRANCHES, branchLabel, cfg, OPEN_STAGES, PRODUCTS, STAGES, productBy, stageLabel, type Stage } from "@/lib/config";
import { ago, amountText, shortDate } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import { Page } from "@/components/shell";
import { Avatar, Button, Card, Dialog, Empty, ErrorBox, Field, Input, Loading, Seg, Select, Tag } from "@/components/ui";
import { CallBtn, DueChip, HeatChip, KycChip, ProductTag, StageChip } from "@/components/lead-bits";
import { useCall } from "@/components/call-flow";
import { needsAnswers, StageMoveDialog } from "@/components/stage-move";

const LIMIT = 500;

function useLeads(f: { q: string; stage: string; product: string; heat: string; owner: string; source: string; branch: string }) {
  return useQuery({
    queryKey: ["leads", f],
    queryFn: async () => {
      let b = supabase.from("leads_list").select("*", { count: "exact" });
      if (f.stage === "open") b = b.in("stage", OPEN_STAGES);
      else if (f.stage && f.stage !== "all") b = b.eq("stage", f.stage);
      if (f.product) b = b.contains("products_interest", [f.product]);
      if (f.heat) b = b.eq("heat", f.heat);
      if (f.owner === "none") b = b.is("owner_id", null); else if (f.owner) b = b.eq("owner_id", f.owner);
      if (f.source) b = b.eq("source", f.source);
      if (f.branch) b = b.eq("owner_branch", f.branch);
      const s = f.q.trim().replace(/[%,()*\\]/g, " ").trim();
      if (/^\d{4}$/.test(s)) b = b.eq("phone_last4", s);
      else if (s) b = b.or(`name.ilike.%${s}%,city.ilike.%${s}%,occupation.ilike.%${s}%`);
      b = b.order("prio_overdue").order("prio_stage").order("prio_heat").order("created_at").limit(LIMIT);
      const { data, error, count } = await b;
      if (error) throw new Error(error.message);
      return { rows: (data ?? []) as LeadRow[], count: count ?? 0 };
    },
  });
}

export default function Leads() {
  const me = useMe();
  const { isManager } = useAuth();
  const [sp, setSp] = useSearchParams();
  const view = (sp.get("view") as "table" | "board") ?? "table";
  const set = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); setSp(n, { replace: true }); };
  const f = { q: sp.get("q") ?? "", stage: sp.get("stage") ?? (view === "board" ? "all" : "open"), product: sp.get("product") ?? "",
              heat: sp.get("heat") ?? "", owner: sp.get("owner") ?? "", source: sp.get("source") ?? "", branch: sp.get("branch") ?? "" };
  const leads = useLeads(view === "board" ? { ...f, stage: "all" } : f);
  const team = useQuery({ queryKey: ["team"], queryFn: api.team, enabled: me.role !== "caller" });
  const sources = useQuery({ queryKey: ["sources"], queryFn: async () =>
    [...new Set((await q<{ source: string }[]>(supabase.from("leads").select("source").limit(2000))).map((r) => r.source).filter(Boolean))].sort() });
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState(f.q);

  const filters = (
    <div className="flex flex-wrap items-center gap-2">
      <form className="flex h-[34px] w-full items-center gap-2 rounded-lg border border-line bg-white px-3 text-muted sm:w-[240px]"
        onSubmit={(e) => { e.preventDefault(); set("q", text.trim()); }}>
        <Search className="size-4" />
        <input value={text} onChange={(e) => setText(e.target.value)} onBlur={() => set("q", text.trim())} placeholder="Name, city or last 4 digits"
          className="min-w-0 flex-1 bg-transparent text-[12.5px] text-ink outline-none" />
      </form>
      {view === "table" && (
        <Mini value={f.stage} onChange={(v) => set("stage", v === "open" ? "" : v)}>
          <option value="open">Stage: Open</option><option value="all">Stage: All</option>
          {STAGES.map((s) => <option key={s.key} value={s.key}>Stage: {s.label}</option>)}
        </Mini>
      )}
      <Mini value={f.product} onChange={(v) => set("product", v)}>
        <option value="">Product: All</option>{PRODUCTS.map((p) => <option key={p.code} value={p.code}>{p.tag}</option>)}
      </Mini>
      <Mini value={f.heat} onChange={(v) => set("heat", v)}>
        <option value="">Heat: All</option><option value="hot">Hot</option><option value="warm">Warm</option><option value="cold">Cold</option>
      </Mini>
      {isManager && BRANCHES.length > 1 && (
        <Mini value={f.branch} onChange={(v) => set("branch", v)}>
          <option value="">Branch: All</option>{BRANCHES.map((b) => <option key={b} value={b}>{branchLabel(b)}</option>)}
        </Mini>
      )}
      {me.role !== "caller" && (
        <Mini value={f.owner} onChange={(v) => set("owner", v)}>
          <option value="">Owner: Everyone</option><option value="none">No owner</option>
          {team.data?.filter((p) => p.is_active).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
        </Mini>
      )}
      <Mini value={f.source} onChange={(v) => set("source", v)}>
        <option value="">Source: All</option>{sources.data?.map((s) => <option key={s} value={s}>{s}</option>)}
      </Mini>
      <span className="ml-auto hidden text-[12.5px] text-muted md:inline">Sort: <b className="text-ink">Priority</b></span>
    </div>
  );

  return (
    <Page title="Leads" search={false}
      extra={<>
        <span className="text-muted">{leads.data ? `${leads.data.count} ${view === "board" ? "leads" : f.stage === "open" ? "open leads" : "leads"}` : ""}</span>
        <Seg value={view} onChange={(v) => set("view", v === "table" ? "" : v)} options={[{ value: "table", label: "Table" }, { value: "board", label: "Board" }]} />
      </>}
      actions={me.role !== "ops" && <>
        <Seg className="md:hidden" value={view} onChange={(v) => set("view", v === "table" ? "" : v)} options={[{ value: "table", label: "Table" }, { value: "board", label: "Board" }]} />
        <div className="ml-auto flex gap-2">
          {isManager && <Link to="/import"><Button><Upload className="size-4" /> <span className="hidden sm:inline">Import CSV</span></Button></Link>}
          <Button variant="primary" onClick={() => setAdding(true)}><Plus className="size-4" /> Add lead</Button>
        </div>
      </>}
      bodyClass={view === "board" ? "flex flex-col gap-3.5 lg:py-4" : "flex flex-col gap-3.5"}>
      {me.role === "ops" && <div className="rounded-xl border border-sky-line bg-sky-pale px-4 py-2.5 text-[12.5px] text-sky-ink">Back office view: leads at Proposal and Invested, for KYC and paperwork.</div>}
      {filters}
      {leads.isLoading ? <Loading /> : leads.error ? <ErrorBox error={leads.error} /> :
        view === "board" ? <Board rows={leads.data!.rows} canMove={me.role !== "ops"} /> : <Table rows={leads.data!.rows} showOwner={me.role !== "caller"} total={leads.data!.count} />}
      {adding && <AddLead onClose={() => setAdding(false)} team={team.data} />}
    </Page>
  );
}

function Mini({ value, onChange, children }: { value: string; onChange: (v: string) => void; children: React.ReactNode }) {
  return <Select value={value} onChange={(e) => onChange(e.target.value)} className="h-[34px] w-auto rounded-lg py-0 pl-3 text-[12.5px] font-medium">{children}</Select>;
}

// ---------------------------------------------------------------- table
function Table({ rows, showOwner, total }: { rows: LeadRow[]; showOwner: boolean; total: number }) {
  const nav = useNavigate();
  const { startCall } = useCall();
  const me = useMe();
  if (!rows.length) return <Card><Empty icon={<Users className="size-8" />} title="No leads here">Try another filter, or add a lead.</Empty></Card>;
  return (
    <Card className="overflow-x-auto">
      <table className="hidden w-full border-collapse md:table">
        <thead><tr className="[&>th]:whitespace-nowrap [&>th]:border-b [&>th]:border-line [&>th]:px-2.5 [&>th]:py-2.5 [&>th]:text-left [&>th]:label-caps">
          <th className="pl-[18px]">Name</th><th>Stage</th><th>Products</th><th>Next step</th>{showOwner && <th>Owner</th>}<th>City</th><th className="hidden 2xl:table-cell">Source</th><th>Last contact</th><th />
        </tr></thead>
        <tbody>
          {rows.map((l) => (
            <tr key={l.id} onClick={() => nav(`/leads/${l.id}`)} className="cursor-pointer hover:bg-page [&>td]:whitespace-nowrap [&>td]:border-b [&>td]:border-line [&>td]:px-2.5 [&>td]:py-2.5 [&>td]:text-[12.5px]">
              <td className="pl-[18px]"><div className="flex items-center gap-2"><b className="text-[13px]">{l.name}</b><HeatChip heat={l.heat} /></div></td>
              <td><StageChip stage={l.stage} />{me.role === "ops" && <span className="ml-1.5"><KycChip status={l.kyc_status} /></span>}</td>
              <td><div className="flex gap-1">{l.products_interest.map((p) => <ProductTag key={p} code={p} />)}</div></td>
              <td className="max-w-[240px]"><div className="flex items-center gap-2"><span className="truncate">{l.next_step || <span className="text-muted">—</span>}</span><DueChip date={l.next_step_at} stage={l.stage} /></div></td>
              {showOwner && <td>{l.owner_name ? <div className="flex items-center gap-2"><Avatar initials={l.owner_initials} className="size-[22px] text-[9px]" />{l.owner_name}</div> : <span className="text-muted">No owner</span>}</td>}
              <td>{l.city || <span className="text-muted">—</span>}</td>
              <td className="hidden text-muted 2xl:table-cell">{l.source}</td>
              <td className="text-muted">{l.last_contact_at ? ago(l.last_contact_at) : "Not contacted"}</td>
              <td className="pr-[18px]" onClick={(e) => e.stopPropagation()}>
                {me.role !== "ops" && (me.role !== "caller" || l.owner_id === me.id) && l.stage !== "lost" &&
                  <CallBtn className="size-8" onClick={() => startCall({ id: l.id, name: l.name, heat: l.heat, stage: l.stage })} />}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="md:hidden">
        {rows.map((l) => (
          <div key={l.id} className="flex items-center gap-3 border-t border-line px-4 py-3 first:border-t-0">
            <button className="min-w-0 flex-1 text-left" onClick={() => nav(`/leads/${l.id}`)}>
              <div className="flex flex-wrap items-center gap-1.5"><b>{l.name}</b><HeatChip heat={l.heat} /><StageChip stage={l.stage} /></div>
              <div className="mt-0.5 truncate text-[12px] text-muted">{l.next_step || stageLabel(l.stage)}{l.city ? ` · ${l.city}` : ""}</div>
              <DueChip date={l.next_step_at} stage={l.stage} className="mt-1.5" />
            </button>
            {me.role !== "ops" && l.stage !== "lost" && <CallBtn onClick={() => startCall({ id: l.id, name: l.name, heat: l.heat, stage: l.stage })} />}
          </div>
        ))}
      </div>
      {total > rows.length && <div className="border-t border-line px-[18px] py-3 text-center text-[12px] text-muted">Showing the first {rows.length} of {total}. Use search or filters to narrow down.</div>}
    </Card>
  );
}

// ---------------------------------------------------------------- board
const BOARD: Stage[] = ["new", "talking", "meeting", "proposal", "invested"];

function Board({ rows, canMove }: { rows: LeadRow[]; canMove: boolean }) {
  const qc = useQueryClient();
  const [move, setMove] = useState<{ lead: LeadRow; to: Stage } | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }));
  const by = useMemo(() => {
    const m: Record<string, LeadRow[]> = {};
    for (const r of rows) (m[r.stage] ??= []).push(r);
    return m;
  }, [rows]);

  async function onDragEnd(e: DragEndEvent) {
    const lead = rows.find((r) => r.id === e.active.id);
    const to = e.over?.id as Stage | undefined;
    if (!lead || !to || to === lead.stage) return;
    if (needsAnswers(lead, to)) return setMove({ lead, to });
    try { await act.moveStage(lead.id, to); await qc.invalidateQueries(); toast.success(`${lead.name} → ${stageLabel(to)}`); }
    catch (err) { toast.error((err as Error).message); }
  }

  return (
    <DndContext sensors={sensors} onDragEnd={onDragEnd}>
      <div className="-mx-4 flex min-h-[calc(100dvh-220px)] gap-3.5 overflow-x-auto px-4 pb-2 lg:mx-0 lg:px-0">
        {BOARD.map((s) => <Column key={s} stage={s} rows={by[s] ?? []} canMove={canMove} />)}
        <div className="flex w-[180px] flex-none flex-col gap-3.5 lg:w-[160px] 2xl:w-[200px]">
          <Column stage="not_now" rows={by.not_now ?? []} canMove={canMove} compact />
          <Column stage="lost" rows={by.lost ?? []} canMove={canMove} compact />
        </div>
      </div>
      {move && <StageMoveDialog lead={move.lead} to={move.to} onClose={() => setMove(null)} />}
    </DndContext>
  );
}

function Column({ stage, rows, canMove, compact }: { stage: Stage; rows: LeadRow[]; canMove: boolean; compact?: boolean }) {
  const { setNodeRef, isOver } = useDroppable({ id: stage });
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, compact ? 4 : 25);
  const s = STAGES.find((x) => x.key === stage)!;
  return (
    <div ref={setNodeRef} className={cn("flex flex-col gap-2.5 rounded-[14px] bg-col p-3 transition-colors", compact ? "" : "w-[260px] flex-none lg:w-auto lg:min-w-[172px] lg:flex-1",
      isOver && "bg-go-pale ring-2 ring-go/40")}>
      <div className="flex items-center gap-2 px-1 pb-1 pt-0.5">
        {!compact && <span className={cn("size-[9px] rounded-full", s.dot)} />}
        <b className="text-[13.5px]">{s.label}</b>
        <span className="rounded-full bg-white px-2 py-px text-[11px] font-bold">{rows.length}</span>
      </div>
      {shown.map((l) => <BoardCard key={l.id} lead={l} canMove={canMove} compact={compact} />)}
      {isOver && <div className="grid h-[52px] place-items-center rounded-[11px] border-2 border-dashed border-go bg-go/5 text-[12px] font-bold text-go">Drop to move here</div>}
      {rows.length > shown.length && <button className="py-1 text-center text-[12px] font-semibold text-muted hover:text-ink" onClick={() => setAll(true)}>Show {rows.length - shown.length} more</button>}
      {!rows.length && !isOver && <div className="py-3 text-center text-[11.5px] text-muted">Empty</div>}
    </div>
  );
}

function BoardCard({ lead: l, canMove, compact }: { lead: LeadRow; canMove: boolean; compact?: boolean }) {
  const nav = useNavigate();
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: l.id, disabled: !canMove });
  const style = transform ? { transform: `translate(${transform.x}px, ${transform.y}px) rotate(-2deg)`, zIndex: 50 } : undefined;
  const p = productBy(l.open_product);
  const overdue = l.overdue;
  if (compact) return (
    <div ref={setNodeRef} style={style} {...listeners} {...attributes} onClick={() => !isDragging && nav(`/leads/${l.id}`)}
      className={cn("cursor-pointer touch-manipulation rounded-[11px] border border-line bg-white px-2.5 py-2", isDragging && "shadow-xl")}>
      <div className="text-[12.5px] font-bold">{l.name}</div>
      <div className="text-[11px] text-muted">{l.stage === "not_now" ? `Try again ${shortDate(l.next_step_at)}` : "Lost"}</div>
    </div>
  );
  return (
    <div ref={setNodeRef} style={style} {...listeners} {...attributes} onClick={() => !isDragging && nav(`/leads/${l.id}`)}
      className={cn("flex cursor-pointer touch-manipulation flex-col gap-1.5 rounded-[11px] border border-line bg-white p-3 hover:border-[#cfcbe0]",
        l.stage === "invested" && "border-l-[3px] border-l-go", isDragging && "border-go shadow-[0_10px_24px_rgba(31,19,90,.18)]")}>
      <div className="text-[13.5px] font-bold">{l.name}</div>
      <div className="flex flex-wrap gap-1"><HeatChip heat={l.heat} />{l.products_interest.slice(0, 3).map((c) => <ProductTag key={c} code={c} />)}</div>
      {l.stage === "proposal" && p && l.open_amount && <div className="text-[12.5px] font-bold">{amountText(l.open_amount, p.kind)}</div>}
      {l.next_step && <div className={cn("text-[12px]", overdue ? "font-semibold text-bad" : "text-muted")}>{l.next_step}{overdue ? " · overdue" : l.next_step_at ? ` · ${shortDate(l.next_step_at)}` : ""}</div>}
      <div className="flex items-center gap-1.5 text-[11px] text-muted">
        <Avatar initials={l.owner_initials} className="size-[22px] text-[9px]" />
        {l.last_contact_at ? `Last call ${ago(l.last_contact_at)}` : `Not contacted · ${ago(l.created_at)}`}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- add lead
function AddLead({ onClose, team }: { onClose: () => void; team?: Profile[] }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const { isManager } = useAuth();
  const me = useMe();
  const [f, setF] = useState({ name: "", phone: "", email: "", city: "", occupation: "", source: "", owner_id: me.id });
  const [prods, setProds] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const up = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  async function save() {
    setErr(null);
    if (f.name.trim().length < 2) return setErr("Name is required.");
    const digits = f.phone.replace(/\D/g, "").slice(-10);
    if (digits.length < 10 && !f.email.includes("@")) return setErr("Add a 10-digit mobile number or an email.");
    if (digits.length === 10 && !new RegExp(cfg.locale.phonePattern).test(digits)) return setErr("That mobile number does not look right.");
    setBusy(true);
    try {
      const r = await act.addLead({ ...f, products: prods, owner_id: isManager ? f.owner_id : undefined });
      await qc.invalidateQueries();
      toast.success("Lead added");
      onClose(); nav(`/leads/${r.id}`);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Add lead" sub="We check the number against every lead first, so nobody is added twice."
      footer={<><Button className="flex-1" onClick={onClose}>Cancel</Button><Button className="flex-1" variant="primary" busy={busy} onClick={save}>Add lead</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name" className="col-span-2"><Input value={f.name} onChange={up("name")} autoFocus maxLength={80} /></Field>
        <Field label="Mobile"><Input inputMode="tel" placeholder="10 digits" value={f.phone} onChange={up("phone")} maxLength={16} /></Field>
        <Field label="Email (optional)"><Input type="email" value={f.email} onChange={up("email")} maxLength={120} /></Field>
        <Field label="City / area"><Input value={f.city} onChange={up("city")} maxLength={60} /></Field>
        <Field label="Job / business"><Input value={f.occupation} onChange={up("occupation")} maxLength={60} /></Field>
        <Field label="Source">
          <Select value={f.source} onChange={up("source")}>
            <option value="">Added by hand</option>
            {[...Object.values(cfg.enquiry.sources), "Walk-in", "Existing client"].map((s) => <option key={s}>{s}</option>)}
          </Select>
        </Field>
        {isManager && (
          <Field label="Owner">
            <Select value={f.owner_id} onChange={up("owner_id")}>
              {team?.filter((p) => p.is_active && p.role !== "ops").map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
            </Select>
          </Field>
        )}
        <div className="col-span-2">
          <div className="mb-1.5 text-[12px] font-semibold">Interested in</div>
          <div className="flex flex-wrap gap-1.5">
            {PRODUCTS.map((p) => <Tag key={p.code} on={prods.includes(p.code)} onClick={() => setProds((x) => x.includes(p.code) ? x.filter((y) => y !== p.code) : [...x, p.code])}>{p.tag}</Tag>)}
          </div>
        </div>
        {err && <div className="col-span-2 rounded-lg bg-bad-pale px-3 py-2 text-[12.5px] font-medium text-bad">{err}</div>}
      </div>
    </Dialog>
  );
}
