// Shared building blocks, in the approved mockup style (shadcn-like, Akta colours).
import * as D from "@radix-ui/react-dialog";
import { cva, type VariantProps } from "class-variance-authority";
import { X, Loader2 } from "lucide-react";
import { forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

// ---------------------------------------------------------------- button
const btn = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[9px] border font-semibold transition-colors disabled:opacity-50 disabled:pointer-events-none",
  {
    variants: {
      variant: {
        default: "bg-white border-line text-ink hover:bg-page",
        primary: "bg-navy border-navy text-white hover:bg-navy-2",
        go: "bg-go border-go text-white hover:bg-go-dark",
        sky: "bg-sky-pale border-sky-line text-sky-ink hover:bg-[#d6f1fa]",
        danger: "bg-white border-[#F3C4C4] text-bad hover:bg-bad-pale",
        ghost: "border-transparent bg-transparent text-muted hover:bg-grey-pale hover:text-ink",
      },
      size: { sm: "h-[30px] px-[11px] text-[12px] rounded-[7px]", md: "h-[38px] px-4 text-[13px]", lg: "h-[46px] px-[22px] text-[14px]", icon: "h-[38px] w-[38px] p-0" },
    },
    defaultVariants: { variant: "default", size: "md" },
  },
);
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof btn> { busy?: boolean }
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, busy, children, disabled, ...p }, ref) => (
  <button ref={ref} className={cn(btn({ variant, size }), className)} disabled={disabled || busy} {...p}>
    {busy && <Loader2 className="size-4 animate-spin" />}
    {children}
  </button>
));
Button.displayName = "Button";

// ---------------------------------------------------------------- card, chip
export const Card = ({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) =>
  <div className={cn("rounded-[14px] border border-line bg-white", className)} {...p} />;

const chip = cva("inline-flex items-center gap-[5px] whitespace-nowrap rounded-full px-[9px] py-[3px] text-[11px] font-semibold", {
  variants: {
    tone: {
      red: "bg-bad-pale text-bad", amber: "bg-due-pale text-due", green: "bg-go-pale text-go", blue: "bg-info-pale text-info",
      grey: "bg-grey-pale text-muted", sky: "bg-sky-pale text-sky-ink", navy: "bg-[#E9E7F3] text-navy",
      hot: "bg-hot-pale text-hot", warm: "bg-due-pale text-due", cold: "bg-info-pale text-info",
    },
  },
  defaultVariants: { tone: "grey" },
});
export type Tone = NonNullable<VariantProps<typeof chip>["tone"]>;
export const Chip = ({ tone, className, ...p }: React.HTMLAttributes<HTMLSpanElement> & { tone?: Tone }) =>
  <span className={cn(chip({ tone }), className)} {...p} />;

export const Label = ({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) => <div className={cn("label-caps", className)} {...p} />;

// ---------------------------------------------------------------- form
const field = "w-full rounded-[10px] border border-line bg-white px-3 text-[13px] text-ink placeholder:text-muted/70 focus:border-sky focus:outline-none focus:ring-2 focus:ring-sky/20 disabled:bg-page";
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) =>
  <input ref={ref} className={cn(field, "h-10", className)} {...p} />);
Input.displayName = "Input";
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) =>
  <textarea ref={ref} className={cn(field, "min-h-[64px] py-2.5 leading-relaxed", className)} {...p} />);
Textarea.displayName = "Textarea";
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(({ className, ...p }, ref) =>
  <select ref={ref} className={cn(field, "h-10 appearance-none bg-[url('data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%2210%22 height=%226%22><path d=%22M0 0l5 6 5-6z%22 fill=%22%236E6A85%22/></svg>')] bg-[right_12px_center] bg-no-repeat pr-8", className)} {...p} />);
Select.displayName = "Select";

export function Field({ label, hint, error, children, className }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode; className?: string }) {
  return (
    <label className={cn("flex flex-col gap-1.5", className)}>
      <span className="text-[12px] font-semibold text-ink">{label}</span>
      {children}
      {error ? <span className="text-[12px] font-medium text-bad">{error}</span> : hint ? <span className="text-[11.5px] text-muted">{hint}</span> : null}
    </label>
  );
}

/** Segmented control (Table | Board, Mine | Team). */
export function Seg<T extends string>({ value, onChange, options, className }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; className?: string }) {
  return (
    <div className={cn("inline-flex rounded-[9px] bg-grey-pale p-[3px]", className)} role="tablist">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={value === o.value} onClick={() => onChange(o.value)}
          className={cn("rounded-[7px] px-3.5 py-1.5 text-[12.5px] font-semibold text-muted", value === o.value && "bg-white text-ink shadow-[0_1px_2px_rgba(0,0,0,.08)]")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Pick-one buttons (After the call outcomes, enquiry options). */
export function Pick({ on, onClick, dot, children, className }: { on: boolean; onClick: () => void; dot?: string; children: ReactNode; className?: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on}
      className={cn("flex items-center gap-2 rounded-[11px] border-[1.5px] border-line bg-white px-2.5 py-[10px] text-left text-[12.5px] font-semibold",
        on && "border-go bg-go-pale text-go", className)}>
      {dot && <i className={cn("size-[9px] flex-none rounded-full", dot)} />}
      {children}
    </button>
  );
}

export function Tag({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on}
      className={cn("rounded-full border border-line bg-white px-2.5 py-1.5 text-[11.5px] font-semibold", on && "border-navy bg-navy text-white")}>
      {children}
    </button>
  );
}

// ---------------------------------------------------------------- dialog (bottom sheet on phones)
export function Dialog({ open, onOpenChange, title, sub, children, footer, wide }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: ReactNode; sub?: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 bg-[rgba(31,19,90,.45)] data-[state=open]:animate-in" />
        <D.Content
          className={cn("fixed z-50 flex max-h-[92dvh] w-full flex-col bg-white shadow-2xl outline-none",
            "inset-x-0 bottom-0 rounded-t-[26px] sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-[18px]",
            wide ? "sm:w-[640px]" : "sm:w-[480px]")}>
          <div className="mx-auto mt-2.5 h-1 w-10 rounded bg-line sm:hidden" />
          <div className="flex items-start gap-3 px-5 pb-2 pt-4">
            <div className="min-w-0 flex-1">
              <D.Title className="text-[17px] font-bold leading-tight">{title}</D.Title>
              {sub ? <D.Description className="mt-0.5 text-[12.5px] text-muted">{sub}</D.Description> : <D.Description className="sr-only">{String(title)}</D.Description>}
            </div>
            <D.Close className="-mr-1 rounded-lg p-1.5 text-muted hover:bg-grey-pale" aria-label="Close"><X className="size-5" /></D.Close>
          </div>
          <div className="flex-1 overflow-y-auto px-5 pb-4">{children}</div>
          {footer && <div className="flex gap-2 border-t border-line px-5 py-3.5 pb-safe">{footer}</div>}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

// ---------------------------------------------------------------- misc
export const Avatar = ({ initials, className, owner }: { initials?: string | null; className?: string; owner?: boolean }) => (
  <div className={cn("grid size-[30px] flex-none place-items-center rounded-full bg-navy-3 text-[11px] font-bold text-white", owner && "bg-sky text-navy", className)}>
    {(initials || "?").slice(0, 2)}
  </div>
);

export const Spinner = ({ className }: { className?: string }) => <Loader2 className={cn("size-5 animate-spin text-muted", className)} />;

export function Empty({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      {icon && <div className="mb-1 text-muted">{icon}</div>}
      <div className="text-[14px] font-bold">{title}</div>
      {children && <div className="max-w-sm text-[12.5px] leading-relaxed text-muted">{children}</div>}
    </div>
  );
}

export function Loading() {
  return <div className="grid place-items-center py-16"><Spinner className="size-6" /></div>;
}

export function ErrorBox({ error }: { error: unknown }) {
  return <div className="rounded-xl border border-[#F3C4C4] bg-bad-pale px-4 py-3 text-[13px] font-medium text-bad">{(error as Error)?.message ?? "Something went wrong."}</div>;
}
