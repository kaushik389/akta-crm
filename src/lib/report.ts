// Results periods and the end-of-day report text (shared on WhatsApp). Pure functions, no network.
import type { ResultRow } from "./api";
import { BRANCHES, branchLabel, cfg } from "./config";
import { addDays, inr, shortDate, timeOf, weekdayDate } from "./format";

export type PeriodKey = "today" | "yesterday" | "week" | "month" | "last_month";
export interface Period { key: PeriodKey; label: string; from: string; to: string }

/** Monday-start weeks; months from the 1st. `today` is YYYY-MM-DD in the business time zone. */
export function periodOf(key: PeriodKey, today: string): Period {
  const dow = (new Date(today + "T00:00:00Z").getUTCDay() + 6) % 7; // Monday = 0
  const first = today.slice(0, 8) + "01";
  switch (key) {
    case "yesterday": return { key, label: "Yesterday", from: addDays(today, -1), to: addDays(today, -1) };
    case "week": return { key, label: "This week", from: addDays(today, -dow), to: today };
    case "month": return { key, label: "This month", from: first, to: today };
    case "last_month": { const to = addDays(first, -1); return { key, label: "Last month", from: to.slice(0, 8) + "01", to }; }
    default: return { key: "today", label: "Today", from: today, to: today };
  }
}

export const n = (v: unknown) => Number(v ?? 0) || 0;
export const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

/** Branch order from the settings, then name: the same order as the Results table. */
export const byBranch = (rows: ResultRow[]) => {
  const rank = (b: string) => { const i = BRANCHES.indexOf(b); return i < 0 ? BRANCHES.length : i; };
  return [...rows].sort((a, b) => rank(a.branch) - rank(b.branch) || a.full_name.localeCompare(b.full_name));
};

/** Adds up rows (for the team line and branch subtotals). */
export function totals(rows: ResultRow[]) {
  const t = { people: rows.length, present: 0, calls: 0, connected: 0, target: 0, meetings: 0, proposals: 0,
              sip: 0, lumpsum: 0, premium: 0, loans: 0, pending: 0, overdue: 0, stuck: 0, due_next: 0 };
  for (const r of rows) {
    t.present += r.days_present > 0 ? 1 : 0; t.calls += n(r.calls); t.connected += n(r.connected); t.target += n(r.call_target);
    t.meetings += n(r.meetings_fixed); t.proposals += n(r.proposals); t.sip += n(r.sip_per_month); t.lumpsum += n(r.lumpsum);
    t.premium += n(r.premium); t.loans += n(r.loans); t.pending += n(r.pending_amount);
    t.overdue += n(r.overdue); t.stuck += n(r.stuck); t.due_next += n(r.due_next);
  }
  return t;
}

function moneyLine(m: { sip: number; lumpsum: number; premium: number; loans: number }) {
  const parts = [
    m.sip && `New SIP ${inr(m.sip)}/month`, m.lumpsum && `Lumpsum ${inr(m.lumpsum)}`,
    m.premium && `Premium ${inr(m.premium)}`, m.loans && `Loans ${inr(m.loans)}`,
  ].filter(Boolean);
  return parts.length ? `Approved: ${parts.join(" · ")}` : "";
}

/** The WhatsApp text: a team block (when more than one person) and one block per person. */
export function reportText(rows: ResultRow[], period: Period, branch?: string): string {
  const oneDay = period.from === period.to;
  const when = oneDay ? weekdayDate(period.from) : `${shortDate(period.from)} – ${shortDate(period.to)}`;
  const out = [`*${cfg.company.name} · ${oneDay ? "Day report" : "Results"}*`, [when, branch && branchLabel(branch)].filter(Boolean).join(" · "), ""];
  const nextDay = rows.find((r) => r.next_day)?.next_day;

  if (rows.length > 1) {
    const t = totals(rows);
    out.push(`*Team* · ${t.people} people · ${oneDay ? `${t.present} checked in` : `${t.present} came in`}`,
      `Calls ${t.calls} / ${t.target} · picked up ${t.connected} (${pct(t.connected, t.calls)}%)`,
      `Meetings fixed ${t.meetings} · proposals ${t.proposals}`);
    const m = moneyLine(t); if (m) out.push(m);
    if (t.pending) out.push(`Waiting for approval: ${inr(t.pending)}`);
    out.push("");
  }
  for (const r of byBranch(rows)) {
    const where = r.branch ? ` · ${branchLabel(r.branch)}` : "";
    const present = oneDay
      ? (r.check_in_at ? `in ${timeOf(r.check_in_at)}${r.check_out_at ? ` – ${timeOf(r.check_out_at)}` : ""}` : "not checked in")
      : `in ${r.days_present} / ${r.working_days} days`;
    out.push(`*${r.full_name}*${where} · ${present}`,
      `Calls ${n(r.calls)} / ${n(r.call_target)} · picked up ${n(r.connected)} · meetings ${n(r.meetings_fixed)} · proposals ${n(r.proposals)}`);
    const m = moneyLine({ sip: n(r.sip_per_month), lumpsum: n(r.lumpsum), premium: n(r.premium), loans: n(r.loans) });
    if (m) out.push(m);
    if (n(r.pending_amount)) out.push(`Waiting for approval: ${inr(r.pending_amount)}`);
    const list = [nextDay && n(r.due_next) && `${n(r.due_next)} follow-up${n(r.due_next) === 1 ? "" : "s"} on ${weekdayDate(nextDay)}`,
                  n(r.overdue) && `overdue ${n(r.overdue)}`, n(r.stuck) && `stuck ${n(r.stuck)}`].filter(Boolean);
    if (list.length) out.push(`Next: ${list.join(" · ")}`);
    out.push("");
  }
  return out.join("\n").trim();
}

export const whatsappShareUrl = (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`;
