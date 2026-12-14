// Everything the screens read and write. Writes go only through the database functions
// (migration 2 and 5), which check who you are and what is yours.
import { supabase, SUPABASE_URL } from "./supabase";
import type { ProductKind, Role, Stage } from "./config";

export class ApiError extends Error {
  constructor(message: string, public code?: string) { super(message); }
}

const friendly = (e: { message: string; code?: string }) => {
  if (e.code === "42501" && /permission denied/i.test(e.message)) return "You don't have access to this.";
  if (/Failed to fetch|NetworkError/i.test(e.message)) return "No internet connection. Please try again.";
  return e.message;
};

export async function rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new ApiError(friendly(error), error.code);
  return data as T;
}

/** Runs a supabase-js query and throws a friendly error. */
export async function q<T>(p: PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw new ApiError(friendly(error), error.code);
  return data as T;
}

// ---------------------------------------------------------------- types
export interface Me {
  id: string; full_name: string; initials: string; email: string; role: Role; is_active: boolean; sells: boolean; can_approve: boolean;
  title: string; branch: string; product_scope: string[]; must_change_password: boolean;
}
export interface Profile {
  id: string; full_name: string; initials: string; email: string; role: Role; is_active: boolean; sells: boolean; created_at: string;
  title: string; branch: string; product_scope: string[];
}
export interface RosterRow {
  id: number; full_name: string; title: string; branch: string; role: Role | null; product_scope: string[]; needs_login: boolean;
  email: string | null; profile_id: string | null; added_at: string | null;
}
export interface InviteResult { linked: boolean; full_name: string; email: string; temp_password?: string }
export interface LeadRow {
  id: number; name: string; city: string; occupation: string; stage: Stage; source: string; owner_id: string | null;
  owner_name: string | null; owner_initials: string | null; heat: "hot" | "warm" | "cold" | null; products_interest: string[];
  next_step: string; next_step_at: string | null; last_contact_at: string | null; last_contact_how: string;
  ai_read: string; summary: string; kyc_status: "unknown" | "pending" | "verified"; risk_profile: string; phone_last4: string;
  batch: string; referred_by: number | null; stage_changed_at: string; created_at: string; overdue: boolean;
  open_investment_id: number | null; open_product: string | null; open_amount: number | null; owner_branch: string;
}
export interface QueueRow {
  lead_id: number; name: string; city: string; stage: Stage; heat: LeadRow["heat"]; products: string[];
  next_step: string; next_step_at: string | null; rank: number; tag: "overdue" | "due_today" | "proposal" | "new" | "no_date";
  days_overdue: number | null;
}
export interface TodayStats {
  calls: number; target: number; connected: number; meetings_fixed: number; new_sip_per_month: number; new_sip_count: number; invested_today: number;
}
export interface StuckRow { lead_id: number; name: string; stage: Stage; working_days: number }
export interface InvestmentRow {
  id: number; lead_id: number; lead_name: string; owner_id: string | null; product_code: string; product_name: string; kind: ProductKind; provider: string;
  amount: number; list_amount: number; custom_amount: boolean; status: "open" | "won" | "lost"; created_at: string;
  approved_total: number; pending_total: number; pending_count: number; last_done_on: string | null; owner_branch: string;
}
export interface EntryRow {
  id: number; investment_id: number; lead_id: number; lead_name: string; product_code: string; product_name: string; kind: ProductKind; provider: string;
  amount: number; done_on: string; method: string; note: string; status: "pending" | "approved" | "rejected"; reason: string;
  created_at: string; recorded_by: string | null; recorded_by_name: string | null; decided_by: string | null; decided_at: string | null;
  process_status: "to_do" | "done" | "problem"; process_ref: string; process_note: string;
  processed_by: string | null; processed_by_name: string | null; processed_at: string | null; owner_branch: string;
}
export interface MoneySummary {
  month: string; sip_per_month: number; sip_count: number; lumpsum: number; premium: number; loans: number;
  by_product: Record<string, number>; needs_approval: number;
}
export interface ResultRow {
  user_id: string; full_name: string; initials: string; role: Role; title: string; branch: string;
  calls: number; connected: number; talk_seconds: number; meetings_fixed: number; proposals: number; invested_moves: number;
  money_entries: number; sip_per_month: number; lumpsum: number; premium: number; loans: number; pending_amount: number;
  days_present: number; check_in_at: string | null; check_out_at: string | null; place: string;
  open_leads: number; overdue: number; stuck: number; due_next: number; next_day: string | null; working_days: number; call_target: number;
}
export interface NoteRow { id: number; lead_id: number; call_id: number | null; by_user: string | null; outcome: string; note: string; tags: string[]; next_step: string; next_step_at: string | null; created_at: string }
export interface CallRow { id: number; lead_id: number | null; user_id: string | null; at: string; seconds: number; connected: boolean; direction: string; outcome: string; status: string; summary: string; score: number | null }
export interface HistoryRow { id: number; lead_id: number; stage: Stage; note: string; by_user: string | null; at: string }
export interface AlertRow { id: number; lead_id: number; source: string; repeat: boolean; at: string; seen_at: string | null; leads: { name: string } | null }
export interface Attendance { id: number; user_id: string; day: string; check_in_at: string; check_out_at: string | null; place: string }

// ---------------------------------------------------------------- reads
export const LEAD_COLS = "*";

export const api = {
  me: () => rpc<Me | null>("me"),
  queue: (team: boolean) => rpc<QueueRow[]>("today_queue", { p_team: team }),
  stats: (team: boolean) => rpc<TodayStats>("today_stats", { p_team: team }),
  stuck: (team: boolean) => rpc<StuckRow[]>("stuck_leads", { p_team: team }),
  results: (from: string, to: string, branch?: string) => rpc<ResultRow[]>("team_results", { p_from: from, p_to: to, p_branch: branch || null }),
  money: (month?: string, branch?: string) => rpc<MoneySummary>("money_summary", { p_month: month ?? null, p_branch: branch || null }),

  lead: (id: number) => q<LeadRow>(supabase.from("leads_list").select(LEAD_COLS).eq("id", id).single()),
  team: () => q<Profile[]>(supabase.from("profiles").select("*").order("created_at")),
  roster: () => q<RosterRow[]>(supabase.from("team_roster").select("id, full_name, title, branch, role, product_scope, needs_login, email, profile_id, added_at").order("id")),
  notes: (lead: number) => q<NoteRow[]>(supabase.from("lead_notes").select("*").eq("lead_id", lead).order("created_at", { ascending: false })),
  calls: (lead: number) => q<CallRow[]>(supabase.from("calls").select("id,lead_id,user_id,at,seconds,connected,direction,outcome,status,summary,score").eq("lead_id", lead).order("at", { ascending: false })),
  history: (lead: number) => q<HistoryRow[]>(supabase.from("stage_history").select("*").eq("lead_id", lead).order("at", { ascending: false })),
  leadInvestments: (lead: number) => q<InvestmentRow[]>(supabase.from("investments_list").select("*").eq("lead_id", lead).order("id", { ascending: false })),
  leadEntries: (lead: number) => q<EntryRow[]>(supabase.from("entries_list").select("*").eq("lead_id", lead).order("done_on", { ascending: false })),
  entries: (status?: EntryRow["status"]) => {
    let b = supabase.from("entries_list").select("*").order("created_at", { ascending: false }).limit(300);
    if (status) b = b.eq("status", status);
    return q<EntryRow[]>(b);
  },
  /** Back office: entries sales entered that are not done yet (rejected ones are closed). */
  toProcess: () => q<EntryRow[]>(supabase.from("entries_list").select("*").neq("status", "rejected").in("process_status", ["to_do", "problem"])
    .order("created_at", { ascending: true }).limit(300)),
  investments: () => q<InvestmentRow[]>(supabase.from("investments_list").select("*").order("created_at", { ascending: false }).limit(500)),
  alerts: () => q<AlertRow[]>(supabase.from("lead_alerts").select("id,lead_id,source,repeat,at,seen_at,leads(name)").order("at", { ascending: false }).limit(20)),
  myAttendance: (uid: string, day: string) => q<Attendance | null>(supabase.from("attendance").select("*").eq("user_id", uid).eq("day", day).maybeSingle()),
  attendanceOn: (day: string) => q<Attendance[]>(supabase.from("attendance").select("*").eq("day", day)),
};

// ---------------------------------------------------------------- writes
export const act = {
  afterCall: (lead: number, p: Record<string, unknown>) => rpc<{ ok: boolean; stage: Stage; entry_status?: string }>("after_call", { p_lead: lead, p }),
  moveStage: (lead: number, stage: Stage, p: Record<string, unknown> = {}) => rpc<{ entry_status?: string }>("move_stage", { p_lead: lead, p_stage: stage, p }),
  addLead: (p: Record<string, unknown>) => rpc<{ id: number }>("add_lead", { p }),
  updateLead: (lead: number, p: Record<string, unknown>) => rpc("update_lead", { p_lead: lead, p }),
  addNote: (lead: number, note: string) => rpc("add_note", { p_lead: lead, p_note: note }),
  reassign: (lead: number, owner: string) => rpc("reassign_lead", { p_lead: lead, p_owner: owner }),
  setKyc: (lead: number, status: string, risk?: string) => rpc("set_kyc", { p_lead: lead, p_status: status, p_risk: risk ?? null }),
  recordEntry: (inv: number, p: Record<string, unknown>) => rpc<{ status: string }>("record_entry", { p_investment: inv, p }),
  processEntry: (entry: number, p: { status: "to_do" | "done" | "problem"; ref?: string; note?: string }) => rpc("process_entry", { p_entry: entry, p }),
  decideEntry: (entry: number, approve: boolean, reason = "") => rpc("decide_entry", { p_entry: entry, p_approve: approve, p_reason: reason }),
  importPreview: (rows: unknown[]) => rpc<{ rows: number; new: number; merged: number; skipped: number }>("import_preview", { p_rows: rows }),
  importCommit: (rows: unknown[], file: string, source: string, batch: string, owner: string | null) =>
    rpc<{ rows: number; new: number; merged: number; skipped: number }>("import_commit", { p_rows: rows, p_file: file, p_source: source, p_batch: batch, p_owner: owner }),
  checkIn: (place: string) => rpc("check_in", { p_place: place }),
  checkOut: () => rpc("check_out"),
  setMember: (user: string, p: Record<string, unknown>) => rpc("set_member", { p_user: user, p }),
  alertsSeen: () => rpc("alerts_seen"),
  passwordChanged: () => rpc("password_changed"),
  /** Team → Add: the invite edge function makes the sign-in and returns a one-time temporary password. */
  invite: async (body: Record<string, unknown>): Promise<InviteResult> => {
    const { data, error } = await supabase.functions.invoke("invite", { body });
    if (error) {
      let msg = "Could not add this person. Try again.";
      try { const b = await (error as { context?: Response }).context?.json(); if (b?.error) msg = b.error; } catch { /* keep the default */ }
      if (/Failed to fetch|NetworkError/i.test(error.message)) msg = "No internet connection. Please try again.";
      throw new ApiError(msg);
    }
    return data as InviteResult;
  },

  /** Call / WhatsApp: the browser gets a one-time token, never the number. The server redirects. */
  dial: async (lead: number, kind: "tel" | "wa") => {
    const { token } = await rpc<{ token: string }>("dial_token", { p_lead: lead, p_kind: kind });
    const url = `${SUPABASE_URL}/functions/v1/dial?t=${encodeURIComponent(token)}`;
    if (kind === "wa") window.open(url, "_blank", "noopener");
    else { const a = document.createElement("a"); a.href = url; a.rel = "noopener"; document.body.appendChild(a); a.click(); a.remove(); }
  },
};
