// Move a lead to another stage (board drag, or the Move stage button). Asks only what that stage needs.
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { act, type LeadRow } from "@/lib/api";
import { cfg, STAGES, stageLabel, type Stage } from "@/lib/config";
import { addDays, todayISO } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { Button, Dialog, Field, Input, Select, Textarea } from "./ui";
import { emptyMoney, MoneyFields, moneyPayload } from "./call-flow";

/** True when moving to `to` needs extra answers (so the board opens the dialog instead of moving at once). */
export const needsAnswers = (lead: Pick<LeadRow, "open_investment_id">, to: Stage) =>
  to === "invested" || to === "not_now" || to === "lost" || (to === "proposal" && !lead.open_investment_id);

export function StageMoveDialog({ lead, to: initial, onClose }: { lead: LeadRow; to?: Stage; onClose: () => void }) {
  const qc = useQueryClient();
  const { me } = useAuth();
  const [to, setTo] = useState<Stage | "">(initial ?? "");
  const [money, setMoney] = useState(emptyMoney());
  const [date, setDate] = useState(addDays(todayISO(), cfg.sales.notNowDefaultDays));
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function go() {
    setErr(null);
    if (!to) return setErr("Pick the stage.");
    const p: Record<string, unknown> = { note };
    if (to === "proposal" || to === "invested") {
      const m = moneyPayload(money, to === "invested", !!lead.open_investment_id);
      if (typeof m === "string") return setErr(m);
      Object.assign(p, m);
    }
    if (to === "not_now") {
      if (!date || date <= todayISO()) return setErr("Pick a try-again date after today.");
      p.try_again_on = date;
    }
    if (to === "lost" && !note.trim()) return setErr("Say why it was lost (it helps later).");
    setBusy(true);
    try {
      const r = await act.moveStage(lead.id, to, p);
      await qc.invalidateQueries();
      toast.success(r.entry_status === "pending" ? "Moved. The investment is waiting for the owner's approval." : `Moved to ${stageLabel(to)}`);
      onClose();
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`Move ${lead.name}`} sub={`Now: ${stageLabel(lead.stage)}`}
      footer={<><Button className="flex-1" onClick={onClose}>Cancel</Button><Button className="flex-1" variant="primary" onClick={go} busy={busy}>Move</Button></>}>
      <div className="flex flex-col gap-3.5">
        {!initial && (
          <Field label="Move to">
            <Select value={to} onChange={(e) => setTo(e.target.value as Stage)}>
              <option value="">Pick…</option>
              {STAGES.filter((s) => s.key !== lead.stage || s.key === "invested").map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </Select>
          </Field>
        )}
        {(to === "proposal" || to === "invested") && (
          <MoneyFields value={money} onChange={setMoney} invested={to === "invested"} open={lead.open_investment_id ? lead : null} canApprove={!!me?.can_approve} />
        )}
        {to === "not_now" && (
          <Field label="Try again on" hint="The lead comes back to Today on this date.">
            <Input type="date" value={date} min={addDays(todayISO(), 1)} onChange={(e) => setDate(e.target.value)} />
          </Field>
        )}
        <Field label={to === "lost" ? "Why was it lost?" : "Note (optional)"}>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000}
            placeholder={to === "lost" ? "e.g. Went with bank RM" : ""} />
        </Field>
        {err && <div className="rounded-lg bg-bad-pale px-3 py-2 text-[12.5px] font-medium text-bad">{err}</div>}
      </div>
    </Dialog>
  );
}
