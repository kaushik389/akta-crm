// The one settings file (config/business.json), read at build time.
// The database reads the same file through app_settings (npm run settings).
import raw from "../../config/business.json";

export type ProductKind = "sip" | "lumpsum" | "premium" | "loan";
export interface Product { code: string; name: string; tag: string; kind: ProductKind; unit: string; minAmount: number; listAmount: number;
  group: string; providers: string[]; providerLabel: string }
export interface Option { key: string; en: string; gu: string; hi: string; products?: string[] }

export const cfg = raw as unknown as {
  company: { name: string; shortName: string; tagline: string; region: string; arn: string; arnHolder: string; amfiDisclaimer: string };
  locale: { timeZone: string; currency: string; moneyLocale: string; countryCode: string; phoneDigits: number; phonePattern: string; workingDays: number[] };
  products: Product[];
  sales: { dailyCallTarget: number; stuckAfterWorkingDays: number; notNowDefaultDays: number; approverRoles: string[]; quickTags: string[];
           monthlyGoal: { newSipPerMonth: number; lumpsum: number; premium: number; loans: number } };
  enquiry: { sources: Record<string, string>; whoAreYou: Option[]; incomeBands: Option[]; helpOptions: Option[] };
  team: { branches: string[]; headOfficeCity?: string; checkInPlaces: string[] };
};
export const BRANCHES = cfg.team.branches;
/** How a branch reads on screen: "Head office" shows its city ("Head office · Valsad"). */
export const branchLabel = (b: string) => (b === "Head office" && cfg.team.headOfficeCity ? `Head office · ${cfg.team.headOfficeCity}` : b);

export const PRODUCTS = cfg.products;
export const productBy = (code?: string | null) => PRODUCTS.find((p) => p.code === code);
/** Products in their groups (Mutual funds, Life insurance, ...), in settings order. */
export const PRODUCT_GROUPS = [...new Set(PRODUCTS.map((p) => p.group))].map((g) => ({ group: g, items: PRODUCTS.filter((p) => p.group === g) }));
export const arnLine = () => `AMFI-registered Mutual Fund Distributor · ${cfg.company.arn}${cfg.company.arnHolder ? ` · ${cfg.company.arnHolder}` : ""}`;
export const productTag = (code: string) => productBy(code)?.tag ?? code;

export type Stage = "new" | "talking" | "meeting" | "proposal" | "invested" | "not_now" | "lost";
export const STAGES: { key: Stage; label: string; dot: string }[] = [
  { key: "new", label: "New", dot: "bg-info" },
  { key: "talking", label: "Talking", dot: "bg-navy-3" },
  { key: "meeting", label: "Meeting", dot: "bg-sky" },
  { key: "proposal", label: "Proposal", dot: "bg-sky-ink" },
  { key: "invested", label: "Invested", dot: "bg-go" },
  { key: "not_now", label: "Not now", dot: "bg-muted" },
  { key: "lost", label: "Lost", dot: "bg-bad" },
];
export const stageLabel = (s: string) => STAGES.find((x) => x.key === s)?.label ?? s;
export const OPEN_STAGES: Stage[] = ["new", "talking", "meeting", "proposal"];

export type Role = "owner" | "admin" | "caller" | "ops";
export const ROLE_LABEL: Record<Role, string> = {
  owner: "Owner", admin: "Admin", caller: "Caller / RM", ops: "Back office",
};

export const PAY_METHODS = ["Mandate", "Cheque", "NEFT / RTGS", "UPI", "Online (AMC / platform)", "Cash"];
