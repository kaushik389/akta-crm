import { Phone } from "lucide-react";
import { productTag, stageLabel, type Stage } from "@/lib/config";
import { daysBetween, shortDate, todayISO } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Chip, type Tone } from "./ui";

export const HeatChip = ({ heat }: { heat?: string | null }) =>
  heat ? <Chip tone={heat as Tone}>{heat[0].toUpperCase() + heat.slice(1)}</Chip> : null;

export const ProductTag = ({ code, className }: { code: string; className?: string }) => (
  <span className={cn("whitespace-nowrap rounded-[5px] border border-line bg-white px-[7px] py-[2px] text-[10.5px] font-bold text-navy", className)}>
    {productTag(code)}
  </span>
);

const STAGE_TONE: Record<Stage, Tone> = {
  new: "blue", talking: "navy", meeting: "sky", proposal: "sky", invested: "green", not_now: "grey", lost: "red",
};
export const StageChip = ({ stage }: { stage: Stage }) => <Chip tone={STAGE_TONE[stage]}>{stageLabel(stage)}</Chip>;

/** Overdue N days / Due today / Mon 14 Dec / No date set — one signal per place. */
export function DueChip({ date, stage, className }: { date: string | null; stage?: Stage; className?: string }) {
  if (stage === "invested" || stage === "lost") return null;
  if (!date) return <Chip tone="grey" className={className}>No date set</Chip>;
  const d = daysBetween(date, todayISO());
  if (stage === "not_now") return <Chip tone="grey" className={className}>Try again {shortDate(date)}</Chip>;
  if (d > 0) return <Chip tone="red" className={className}>Overdue {d} day{d > 1 ? "s" : ""}</Chip>;
  if (d === 0) return <Chip tone="amber" className={className}>Due today</Chip>;
  return <Chip tone="grey" className={className}>{d === -1 ? "Tomorrow" : shortDate(date)}</Chip>;
}

export function CallBtn({ onClick, label = "Call", className }: { onClick: () => void; label?: string; className?: string }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label}
      className={cn("grid size-9 flex-none place-items-center rounded-full bg-go text-white hover:bg-go-dark", className)}>
      <Phone className="size-[17px] fill-white stroke-none" />
    </button>
  );
}

export function WaBtn({ onClick, className }: { onClick: () => void; className?: string }) {
  return (
    <button type="button" onClick={onClick} aria-label="WhatsApp" title="WhatsApp"
      className={cn("grid size-9 flex-none place-items-center rounded-full border border-line bg-white text-[11px] font-extrabold text-[#1E9E5A] hover:bg-page", className)}>
      WA
    </button>
  );
}

export const KycChip = ({ status }: { status: string }) =>
  status === "verified" ? <Chip tone="green">✓ KYC verified</Chip> : status === "pending" ? <Chip tone="amber">KYC pending</Chip> : <Chip tone="grey">KYC not checked</Chip>;
