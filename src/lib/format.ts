// Money in Indian style (lakh, crore) and dates in the business's own time zone.
import { cfg, type ProductKind } from "./config";

const TZ = cfg.locale.timeZone;
const LOC = cfg.locale.moneyLocale || "en-IN";

export const inr = (n: number | string | null | undefined) =>
  "₹" + Number(n ?? 0).toLocaleString(LOC, { maximumFractionDigits: 0 });

/** ₹4.8 L, ₹2.1 Cr, or the full amount below one lakh. */
export function inrShort(n: number | string | null | undefined) {
  const v = Number(n ?? 0);
  const trim = (x: number) => x.toFixed(x >= 100 ? 0 : 1).replace(/\.0$/, "");
  if (Math.abs(v) >= 1e7) return `₹${trim(v / 1e7)} Cr`;
  if (Math.abs(v) >= 1e5) return `₹${trim(v / 1e5)} L`;
  return inr(v);
}

export const perUnit = (kind: ProductKind | string) =>
  kind === "sip" ? " / month" : kind === "premium" ? " / year" : kind === "loan" ? " loan" : "";

export const amountText = (amount: number | string, kind: ProductKind | string) =>
  inr(amount) + (kind === "sip" ? " / month SIP" : kind === "premium" ? " / year premium" : kind === "loan" ? " loan" : " lumpsum");

/** Today's date (YYYY-MM-DD) where the business is, not in UTC. */
export const todayISO = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());

export function addDays(iso: string, n: number) {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const daysBetween = (a: string, b: string) =>
  Math.round((new Date(b + "T00:00:00Z").getTime() - new Date(a + "T00:00:00Z").getTime()) / 86400000);

const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-IN", { timeZone: TZ, ...opts });
/** "12 Dec" for a plain date (YYYY-MM-DD). */
export const shortDate = (iso?: string | null) =>
  iso ? new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", day: "numeric", month: "short" }).format(new Date(iso.slice(0, 10) + "T00:00:00Z")) : "";
export const weekdayDate = (iso: string) =>
  new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(iso + "T00:00:00Z"));
export const longToday = () => fmt({ weekday: "long", day: "numeric", month: "long" }).format(new Date());
export const timeOf = (ts?: string | null) => (ts ? fmt({ hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(ts)).toLowerCase() : "");
export const dateOf = (ts?: string | null) => (ts ? fmt({ day: "numeric", month: "short" }).format(new Date(ts)) : "");
export const dateTimeOf = (ts?: string | null) => (ts ? `${dateOf(ts)} · ${timeOf(ts)}` : "");

export function greeting() {
  const h = Number(fmt({ hour: "numeric", hour12: false }).format(new Date()));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

/** "40 min ago", "3 hours ago", "2 days ago". */
export function ago(ts?: string | null) {
  if (!ts) return "";
  const s = Math.max(0, (Date.now() - new Date(ts).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) { const h = Math.floor(s / 3600); return `${h} hour${h > 1 ? "s" : ""} ago`; }
  const d = Math.floor(s / 86400);
  return d === 1 ? "yesterday" : `${d} days ago`;
}

export const duration = (secs: number) => (secs >= 60 ? `${Math.floor(secs / 60)} min ${secs % 60} s` : `${secs} s`);
export const firstName = (n?: string | null) => (n ?? "").split(" ")[0];
