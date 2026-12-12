// Call → After the call → next person. One provider so Today, Leads and a lead's page share it.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { act, api, type LeadRow } from "@/lib/api";
import { cfg, PRODUCT_GROUPS, PAY_METHODS, productBy, stageLabel, type Product, type Stage } from "@/lib/config";
import { addDays, amountText, duration, todayISO, weekdayDate } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { Button, Dialog, Field, Input, Pick, Select, Tag, Textarea } from "./ui";
import { HeatChip } from "./lead-bits";

export interface CallTarget { id: number; name: string; heat?: string | null; stage: Stage }

interface CallCtx {
  /** Dials (through the server) and opens After the call. Pass the queue for "Save & call next". */
  startCall: (t: CallTarget, queue?: CallTarget[]) => void;
  /** Opens After the call without dialling (a call made from the phone directly). */
  logCall: (t: CallTarget) => void;
  whatsapp: (id: number) => void;
}
const Ctx = createContext<CallCtx | null>(null);
export const useCall = () => { const c = useContext(Ctx); if (!c) throw new Error("useCall outside CallProvider"); return c; };

export function CallProvider({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<CallTarget | null>(null);
  const [queue, setQueue] = useState<CallTarget[]>([]);
  const [startedAt, setStartedAt] = useState<number | null>(null);

  const startCall = useCallback((t: CallTarget, q: CallTarget[] = []) => {
    setTarget(t); setQueue(q); setStartedAt(Date.now());
    act.dial(t.id, "tel").catch((e) => toast.error(e.message));
  }, []);
  const logCall = useCallback((t: CallTarget) => { setTarget(t); setQueue([]); setStartedAt(null); }, []);
  const whatsapp = useCallback((id: number) => { act.dial(id, "wa").catch((e) => toast.error(e.message)); }, []);

  const next = queue.length ? queue[queue.findIndex((x) => x.id === target?.id) + 1] : undefined;
  const value = useMemo(() => ({ startCall, logCall, whatsapp }), [startCall, logCall, whatsapp]);

  return (
    <Ctx.Provider value={value}>
      {children}
      {target && (
        <AfterCallDialog key={target.id + ":" + startedAt} target={target} startedAt={startedAt} nextName={next?.name}
          onClose={() => setTarget(null)}
          onNext={next ? () => startCall(next, queue) : undefined} />
      )}
    </Ctx.Provider>
  );
}

// ---------------------------------------------------------------- After the call
type Outcome = "interested" | "meeting_fixed" | "call_back" | "proposal_sent" | "invested" | "not_now" | "no_answer" | "not_interested" | "wrong_number";
const OUTCOMES: { key: Outcome; label: string; dot: string }[] = [
  { key: "interested", label: "Interested", dot: "bg-go" },
  { key: "meeting_fixed", label: "Meeting fixed", dot: "bg-sky" },
  { key: "call_back", label: "Call back", dot: "bg-due" },
  { key: "proposal_sent", label: "Proposal sent", dot: "bg-sky-ink" },
  { key: "invested", label: "Invested", dot: "bg-go" },
  { key: "not_now", label: "Not now", dot: "bg-info" },
  { key: "no_answer", label: "No answer", dot: "bg-muted" },
  { key: "not_interested", label: "Not interested", dot: "bg-bad" },
  { key: "wrong_number", label: "Wrong number", dot: "bg-bad" },
];

function AfterCallDialog({ target, startedAt, nextName, onClose, onNext }: {
  target: CallTarget; startedAt: number | null; nextName?: string; onClose: () => void; onNext?: () => void;
}) {
  const qc = useQueryClient();
  const { me } = useAuth();
  const lead = useQuery({ queryKey: ["lead", target.id], queryFn: () => api.lead(target.id) });
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [nextStep, setNextStep] = useState("");
  const [nextAt, setNextAt] = useState("");
  const [money, setMoney] = useState<MoneyState>(emptyMoney());
  const [tryAgain, setTryAgain] = useState(addDays(todayISO(), cfg.sales.notNowDefaultDays));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<"save" | "next" | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => { if (!startedAt) return; const t = setInterval(() => setTick((x) => x + 1), 1000); return () => clearInterval(t); }, [startedAt]);
  const secs = startedAt ? Math.round((Date.now() - startedAt) / 1000) : 0;
  void tick;

  const open = lead.data?.open_investment_id ? lead.data : null;
  const needsDate = outcome === "meeting_fixed" || outcome === "call_back";

  async function save(goNext: boolean) {
    setErr(null);
    if (!outcome) return setErr("Pick how the call went.");
    if (outcome === "call_back" && (!nextStep.trim() || !nextAt)) return setErr("Add the next step and its date.");
    if (outcome === "meeting_fixed" && !nextAt) return setErr("Pick the meeting date.");
    if (nextAt && nextAt < todayISO()) return setErr("The next-step date is in the past.");
    const p: Record<string, unknown> = { outcome, note, tags, next_step: nextStep, next_step_at: nextAt, seconds: outcome === "no_answer" ? 0 : secs };
    if (outcome === "proposal_sent" || outcome === "invested") {
      const m = moneyPayload(money, outcome === "invested", !!open);
      if (typeof m === "string") return setErr(m);
      Object.assign(p, m);
    }
    if (outcome === "not_now") {
      if (!tryAgain || tryAgain <= todayISO()) return setErr("Pick a try-again date after today.");
      p.try_again_on = tryAgain;
    }
    setBusy(goNext ? "next" : "save");
    try {
      const r = await act.afterCall(target.id, p);
      await qc.invalidateQueries();
      if (r.entry_status === "pending") toast.success("Saved. The investment is waiting for the owner's approval.");
      else toast.success(r.stage !== target.stage ? `Saved · moved to ${stageLabel(r.stage)}` : "Saved");
      if (goNext && onNext) onNext(); else onClose();
    } catch (e) { setErr((e as Error).message); setBusy(null); }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} wide
      title={<span className="flex items-center gap-2">{target.name} <HeatChip heat={target.heat} /></span>}
      sub={startedAt ? `After the call · ${duration(secs)} since you tapped Call` : "Log a call"}
      footer={<>
        <Button className="flex-1" size="lg" onClick={() => save(false)} busy={busy === "save"} disabled={!!busy}>Save</Button>
        {onNext && <Button className="flex-[1.4]" size="lg" variant="go" onClick={() => save(true)} busy={busy === "next"} disabled={!!busy}>
          Save & call {nextName ? nextName.split(" ")[0] : "next"} ›</Button>}
      </>}>
      <div className="flex flex-col gap-3.5">
        <div className="label-caps">How did it go?</div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {OUTCOMES.map((o) => <Pick key={o.key} on={outcome === o.key} dot={o.dot} onClick={() => { setOutcome(o.key); setErr(null); }}>{o.label}</Pick>)}
        </div>

        {(outcome === "proposal_sent" || outcome === "invested") && (
          <MoneyFields value={money} onChange={setMoney} invested={outcome === "invested"} open={open} canApprove={!!me?.can_approve} />
        )}
        {outcome === "not_now" && (
          <Field label="Try again on" hint="The lead comes back to Today on this date.">
            <Input type="date" value={tryAgain} min={addDays(todayISO(), 1)} onChange={(e) => setTryAgain(e.target.value)} />
          </Field>
        )}

        <div className="flex flex-wrap gap-1.5">
          {cfg.sales.quickTags.map((t) => (
            <Tag key={t} on={tags.includes(t)} onClick={() => setTags((x) => (x.includes(t) ? x.filter((y) => y !== t) : [...x, t]))}>{t}</Tag>
          ))}
        </div>
        <Textarea placeholder="Note: what did they say?" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />

        {outcome && !["not_now", "not_interested", "wrong_number"].includes(outcome) && (
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <Input placeholder={outcome === "meeting_fixed" ? "Meeting (place / time)" : "Next step, e.g. Send SIP plan"} value={nextStep}
              onChange={(e) => setNextStep(e.target.value)} maxLength={120} aria-label="Next step" />
            <Input type="date" value={nextAt} min={todayISO()} onChange={(e) => setNextAt(e.target.value)} aria-label="Next step date" className="w-[150px]" />
            {nextAt && <div className="col-span-2 -mt-1 text-[11.5px] text-muted">On {weekdayDate(nextAt)}</div>}
          </div>
        )}
        {needsDate && !nextAt && !err && <div className="-mt-2 text-[11.5px] font-medium text-due">{outcome === "meeting_fixed" ? "Pick the meeting date." : "Add the next step and its date."}</div>}
        {err && <div className="rounded-lg bg-bad-pale px-3 py-2 text-[12.5px] font-medium text-bad">{err}</div>}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- money fields (proposal / invested)
export interface MoneyState { product: string; provider: string; amount: string; entryAmount: string; method: string; on: string }
export const emptyMoney = (): MoneyState => ({ product: "", provider: "", amount: "", entryAmount: "", method: "", on: todayISO() });

/** Returns the payload, or an error message. */
export function moneyPayload(m: MoneyState, invested: boolean, hasOpen: boolean): Record<string, unknown> | string {
  const out: Record<string, unknown> = {};
  if (!hasOpen) {
    if (!m.product) return "Pick the product.";
    const amt = Number(m.amount || (invested ? m.entryAmount : ""));
    if (!(amt > 0)) return "Enter the amount.";
    const min = productBy(m.product)?.minAmount ?? 0;
    if (min && amt < min) return `${productBy(m.product)?.name}: the minimum is ₹${min.toLocaleString("en-IN")}.`;
    out.product = m.product; out.amount = amt;
    if (m.provider.trim()) out.provider = m.provider.trim();
  }
  if (invested) {
    const e = Number(m.entryAmount);
    if (!(e > 0)) return "Enter the amount invested.";
    if (m.on > todayISO()) return "The investment date cannot be in the future.";
    out.entry_amount = e; out.entry_method = m.method; out.entry_on = m.on;
  }
  return out;
}

export function MoneyFields({ value: m, onChange, invested, open, canApprove }: {
  value: MoneyState; onChange: (m: MoneyState) => void; invested: boolean; open: LeadRow | null; canApprove: boolean;
}) {
  const set = (k: keyof MoneyState, v: string) => onChange({ ...m, [k]: v });
  const p = productBy(open?.open_product ?? m.product);
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-page p-3.5">
      {open ? (
        <div className="text-[12.5px]"><span className="text-muted">Proposal on this lead: </span>
          <b>{p?.name} · {amountText(open.open_amount ?? 0, p?.kind ?? "lumpsum")}</b></div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <Field label="Product">
            <Select value={m.product} onChange={(e) => { const np = productBy(e.target.value); onChange({ ...m, product: e.target.value, provider: np?.providers.length === 1 ? np.providers[0] : "" }); }}>
              <option value="">Pick…</option>
              {PRODUCT_GROUPS.map((g) => <optgroup key={g.group} label={g.group}>{g.items.map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}</optgroup>)}
            </Select>
          </Field>
          <Field label={`Proposed amount${p ? ` (${p.unit})` : ""}`} hint={p && p.minAmount > 1 ? `Minimum ₹${p.minAmount.toLocaleString("en-IN")}` : undefined}>
            <Input inputMode="numeric" placeholder="₹" value={m.amount} onChange={(e) => set("amount", e.target.value.replace(/[^\d.]/g, ""))} />
          </Field>
          {p && <ProviderField product={p} value={m.provider} onChange={(v) => set("provider", v)} />}
        </div>
      )}
      {invested && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Field label={p?.kind === "loan" ? "Loan amount disbursed" : p?.kind === "premium" ? "Premium paid now" : "Amount invested now"}>
            <Input inputMode="numeric" placeholder="₹" value={m.entryAmount} onChange={(e) => set("entryAmount", e.target.value.replace(/[^\d.]/g, ""))} />
          </Field>
          <Field label="How">
            <Select value={m.method} onChange={(e) => set("method", e.target.value)}>
              <option value="">Pick…</option>
              {PAY_METHODS.map((x) => <option key={x}>{x}</option>)}
            </Select>
          </Field>
          <Field label="Date" className="col-span-2 sm:col-span-1">
            <Input type="date" value={m.on} max={todayISO()} onChange={(e) => set("on", e.target.value)} />
          </Field>
          {!canApprove && <div className="col-span-2 text-[11.5px] text-muted sm:col-span-3">It counts in the totals once the owner approves it.</div>}
        </div>
      )}
    </div>
  );
}

/** Which company: a pick list when the settings name them (Bajaj Life, Care Health...), else free text (an AMC, a bank). */
export function ProviderField({ product: p, value, onChange }: { product: Product; value: string; onChange: (v: string) => void }) {
  const listed = p.providers.length > 0;
  const other = listed && value !== "" && !p.providers.includes(value);
  return (
    <Field label={`${p.providerLabel || "Company"}${listed ? "" : " (optional)"}`} className="col-span-2">
      {listed ? (
        <div className="flex flex-wrap gap-1.5">
          {p.providers.map((x) => <Tag key={x} on={value === x} onClick={() => onChange(value === x ? "" : x)}>{x}</Tag>)}
          {p.providers.length > 1 && <Tag on={other} onClick={() => onChange(other ? "" : " ")}>Other</Tag>}
          {other && <Input autoFocus value={value.trimStart()} onChange={(e) => onChange(e.target.value || " ")} maxLength={60} placeholder="Company name" className="mt-1" />}
        </div>
      ) : (
        <Input value={value} onChange={(e) => onChange(e.target.value)} maxLength={60}
          placeholder={p.kind === "loan" ? "e.g. HDFC Bank" : p.group === "Mutual funds" ? "e.g. Parag Parikh Flexi Cap" : "Name"} />
      )}
    </Field>
  );
}
