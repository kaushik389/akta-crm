// The frame around every signed-in screen: indigo menu (desktop) / bottom menu (phone), top bar, check-in, alerts.
import { useEffect, useState, type ReactNode } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import * as DM from "@radix-ui/react-dropdown-menu";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BarChart3, Bell, CalendarCheck, IndianRupee, KeyRound, LogOut, MoreHorizontal, Search, Upload, UserCog, Users } from "lucide-react";
import { toast } from "sonner";
import { act, api } from "@/lib/api";
import { useAuth, useMe } from "@/lib/auth";
import { BRANCHES, branchLabel, cfg, OPEN_STAGES, ROLE_LABEL } from "@/lib/config";
import { ago, timeOf, todayISO } from "@/lib/format";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";
import { Avatar, Button, Chip, Dialog, Field, Input, Pick } from "./ui";
import { CallProvider } from "./call-flow";
import { PasswordForm } from "@/pages/SetPassword";

interface NavItem { to: string; label: string; icon: typeof Users; count?: number; alert?: boolean }

function useNav(): NavItem[] {
  const me = useMe();
  const manager = me.role === "owner" || me.role === "admin";
  const queue = useQuery({ queryKey: ["queue", false], queryFn: () => api.queue(false), enabled: me.role !== "ops" });
  const open = useQuery({
    queryKey: ["lead-count"],
    queryFn: async () => (await supabase.from("leads").select("id", { count: "exact", head: true }).in("stage", OPEN_STAGES)).count ?? 0,
  });
  const pending = useQuery({ queryKey: ["entries", "pending"], queryFn: () => api.entries("pending"), enabled: me.role !== "ops" });
  const team = useQuery({ queryKey: ["team"], queryFn: api.team, enabled: manager });
  const process = useQuery({ queryKey: ["entries", "process"], queryFn: api.toProcess, enabled: !me.can_approve });
  // Back office: what is still to process. Sales: entries the back office sent back with a problem.
  const backOffice = me.role === "ops" || manager ? process.data?.length : process.data?.filter((e) => e.process_status === "problem").length;

  const items: NavItem[] = [];
  if (me.role !== "ops") items.push({ to: "/", label: "Today", icon: CalendarCheck, count: queue.data?.length, alert: true });
  items.push({ to: "/leads", label: "Leads", icon: Users, count: open.data });
  items.push({ to: "/investments", label: "Investments", icon: IndianRupee, count: (me.can_approve ? pending.data?.length : backOffice) || undefined, alert: true });
  if (me.role !== "ops") items.push({ to: "/results", label: "Results", icon: BarChart3 });
  if (manager) {
    items.push({ to: "/import", label: "Import", icon: Upload });
    items.push({ to: "/team", label: "Team", icon: UserCog, count: team.data?.filter((p) => !p.is_active).length || undefined, alert: true });
  }
  return items;
}

export function Shell() {
  const items = useNav();
  return (
    <CallProvider>
      <div className="flex min-h-dvh">
        <Sidebar items={items} />
        <div className="flex min-w-0 flex-1 flex-col pb-[72px] lg:pb-0">
          <Outlet />
        </div>
        <BottomNav items={items} />
      </div>
    </CallProvider>
  );
}

function Sidebar({ items }: { items: NavItem[] }) {
  const me = useMe();
  return (
    <aside className="sticky top-0 hidden h-dvh w-[232px] flex-none flex-col gap-0.5 bg-navy px-3.5 py-[22px] text-[#D3CFEA] lg:flex">
      <div className="flex flex-col items-start gap-2 px-2 pb-[22px] pt-0.5">
        <img src="/brand/akta-logo-white.png" alt={cfg.company.name} className="block w-[170px]" />
        <small className="text-[10.5px] tracking-[1.4px] text-navy-ink">{cfg.company.tagline.toUpperCase()}</small>
      </div>
      {items.map((it) => (
        <NavLink key={it.to} to={it.to} end={it.to === "/"}
          className={({ isActive }) => cn("flex items-center gap-2.5 rounded-lg px-2.5 py-[9px] text-[13.5px] hover:bg-navy-2/60", isActive && "bg-navy-2 text-white")}>
          {({ isActive }) => (<>
            <it.icon className={cn("size-[18px] flex-none", isActive ? "text-sky" : "text-[#8E86BE]")} />
            {it.label}
            {it.count != null && it.count > 0 && (
              <span className={cn("ml-auto rounded-full bg-white/10 px-[7px] py-px text-[11px]", it.alert && "bg-sky font-bold text-navy")}>{it.count}</span>
            )}
          </>)}
        </NavLink>
      ))}
      <div className="mt-auto flex items-center gap-2.5 border-t border-navy-2 p-2.5">
        <Avatar initials={me.initials} owner={me.role === "owner"} />
        <div className="min-w-0">
          <b className="block truncate text-[12.5px] text-white">{me.full_name}</b>
          <div className="text-[11px] text-navy-ink">{ROLE_LABEL[me.role]}</div>
        </div>
      </div>
    </aside>
  );
}

function BottomNav({ items }: { items: NavItem[] }) {
  const { signOut } = useAuth();
  const main = items.slice(0, 3), more = items.slice(3);
  return (
    <nav className="fixed inset-x-0 bottom-0 z-30 flex h-[64px] items-stretch justify-around border-t border-line bg-white pb-safe lg:hidden">
      {main.map((it) => (
        <NavLink key={it.to} to={it.to} end={it.to === "/"}
          className={({ isActive }) => cn("relative flex flex-1 flex-col items-center justify-center gap-1 text-[10.5px] font-semibold text-muted", isActive && "text-navy")}>
          <it.icon className="size-5" />{it.label}
          {it.alert && !!it.count && <span className="absolute right-[calc(50%-20px)] top-2 rounded-full bg-sky px-1.5 text-[9.5px] font-bold text-navy">{it.count}</span>}
        </NavLink>
      ))}
      <DM.Root>
        <DM.Trigger className="flex flex-1 flex-col items-center justify-center gap-1 text-[10.5px] font-semibold text-muted"><MoreHorizontal className="size-5" />More</DM.Trigger>
        <DM.Portal>
          <DM.Content side="top" align="end" sideOffset={8} className="z-50 min-w-[200px] rounded-xl border border-line bg-white p-1.5 shadow-xl">
            {more.map((it) => (
              <DM.Item key={it.to} asChild><NavLink to={it.to} className="flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-[13.5px] font-medium outline-none data-[highlighted]:bg-page"><it.icon className="size-4 text-muted" />{it.label}</NavLink></DM.Item>
            ))}
            <DM.Item onSelect={() => signOut()} className="flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-[13.5px] font-medium text-bad outline-none data-[highlighted]:bg-bad-pale"><LogOut className="size-4" />Sign out</DM.Item>
          </DM.Content>
        </DM.Portal>
      </DM.Root>
    </nav>
  );
}

/** A screen's top bar and body. */
export function Page({ title, extra, actions, children, search = true, bodyClass }: {
  title: ReactNode; extra?: ReactNode; actions?: ReactNode; children: ReactNode; search?: boolean; bodyClass?: string;
}) {
  useEffect(() => { if (typeof title === "string") document.title = `${title} · ${cfg.company.name}`; }, [title]);
  return (
    <>
      <header className="sticky top-0 z-20 flex min-h-[56px] flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-white px-4 py-2.5 lg:h-[62px] lg:flex-nowrap lg:gap-4 lg:px-7 lg:py-0">
        <img src="/brand/akta-mark.png" alt="" className="h-7 lg:hidden" />
        <h1 className="min-w-0 truncate text-[17px] font-bold lg:max-w-[340px] lg:flex-none lg:text-[19px]">{title}</h1>
        {extra && <div className="hidden items-center gap-3 whitespace-nowrap md:flex">{extra}</div>}
        <div className="ml-auto flex items-center gap-2 lg:gap-2.5">
          {search && <TopSearch />}
          <CheckIn />
          <Alerts />
          <UserMenu />
        </div>
        {actions && <div className="flex w-full items-center gap-2 overflow-x-auto lg:w-auto lg:flex-none">{actions}</div>}
      </header>
      <main className={cn("flex-1 px-4 py-4 lg:px-7 lg:py-6", bodyClass)}>{children}</main>
    </>
  );
}

function TopSearch() {
  const nav = useNavigate();
  const [q, setQ] = useState("");
  return (
    <form className="hidden h-[38px] w-[280px] items-center gap-2 rounded-[9px] border border-line bg-page px-3 text-muted xl:flex"
      onSubmit={(e) => { e.preventDefault(); nav(`/leads?q=${encodeURIComponent(q.trim())}`); }}>
      <Search className="size-4" />
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, city or last 4 digits…"
        className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-muted" />
    </form>
  );
}

function CheckIn() {
  const me = useMe();
  const qc = useQueryClient();
  const day = todayISO();
  const att = useQuery({ queryKey: ["attendance", me.id, day], queryFn: () => api.myAttendance(me.id, day) });
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState(me.branch ? branchPlace(me.branch) : "Office");
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);
  const a = att.data;

  if (att.isLoading) return null;
  if (a) {
    return (
      <DM.Root>
        <DM.Trigger asChild>
          <button className="outline-none"><Chip tone={a.check_out_at ? "grey" : "green"}>
            ● <span className="hidden sm:inline">{a.check_out_at ? `Checked out ${timeOf(a.check_out_at)}` : `Checked in ${timeOf(a.check_in_at)}${a.place ? ` · ${a.place}` : ""}`}</span>
            <span className="sm:hidden">{a.check_out_at ? "Out" : "In"}</span>
          </Chip></button>
        </DM.Trigger>
        {!a.check_out_at && (
          <DM.Portal><DM.Content align="end" sideOffset={6} className="z-50 rounded-xl border border-line bg-white p-1.5 shadow-xl">
            <DM.Item className="rounded-lg px-3 py-2 text-[13px] font-medium outline-none data-[highlighted]:bg-page"
              onSelect={async () => { try { await act.checkOut(); await qc.invalidateQueries({ queryKey: ["attendance"] }); toast.success("Checked out. See you tomorrow."); } catch (e) { toast.error((e as Error).message); } }}>
              Check out for the day</DM.Item>
          </DM.Content></DM.Portal>
        )}
      </DM.Root>
    );
  }
  const PLACES = [...(BRANCHES.length ? BRANCHES.map(branchPlace) : ["Office"]), ...cfg.team.checkInPlaces];
  return (
    <>
      <Button size="sm" variant="go" onClick={() => setOpen(true)}>Check in</Button>
      <Dialog open={open} onOpenChange={setOpen} title="Check in" sub="Where are you working from today?"
        footer={<Button className="flex-1" variant="go" size="lg" busy={busy} onClick={async () => {
          setBusy(true);
          try { await act.checkIn(place === "Other" ? other : place); await qc.invalidateQueries({ queryKey: ["attendance"] }); setOpen(false); toast.success("Checked in. Have a good day!"); }
          catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
        }}>Check in now</Button>}>
        <div className="grid grid-cols-2 gap-2">
          {[...PLACES, "Other"].map((p) => <Pick key={p} on={place === p} onClick={() => setPlace(p)}>{p}</Pick>)}
        </div>
        {place === "Other" && <Field label="Where?" className="mt-3"><Input value={other} onChange={(e) => setOther(e.target.value)} maxLength={60} /></Field>}
      </Dialog>
    </>
  );
}

function Alerts() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const alerts = useQuery({ queryKey: ["alerts"], queryFn: api.alerts, refetchInterval: 60_000 });
  const unseen = alerts.data?.filter((a) => !a.seen_at).length ?? 0;
  return (
    <DM.Root onOpenChange={(o) => { if (!o && unseen) act.alertsSeen().then(() => qc.invalidateQueries({ queryKey: ["alerts"] })); }}>
      <DM.Trigger className="relative grid size-[38px] flex-none place-items-center rounded-[9px] border border-line bg-white text-ink outline-none hover:bg-page" aria-label={`New enquiries${unseen ? `: ${unseen}` : ""}`}>
        <Bell className="size-[18px]" />
        {unseen > 0 && <span className="absolute right-2 top-2 size-[7px] rounded-full bg-bad" />}
      </DM.Trigger>
      <DM.Portal>
        <DM.Content align="end" sideOffset={6} className="z-50 w-[320px] rounded-xl border border-line bg-white p-1.5 shadow-xl">
          <div className="px-3 pb-1.5 pt-2 label-caps">New enquiries for you</div>
          {!alerts.data?.length && <div className="px-3 py-4 text-[12.5px] text-muted">Nothing new. Enquiry-form leads appear here.</div>}
          {alerts.data?.map((a) => (
            <DM.Item key={a.id} onSelect={() => nav(`/leads/${a.lead_id}`)}
              className="flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2.5 outline-none data-[highlighted]:bg-page">
              {!a.seen_at && <span className="size-2 flex-none rounded-full bg-sky" />}
              <div className="min-w-0 flex-1">
                <b className="block truncate text-[13px]">{a.leads?.name ?? "Lead"}</b>
                <div className="text-[11.5px] text-muted">{a.repeat ? "Asked again" : "New"} · {a.source} · {ago(a.at)}</div>
              </div>
            </DM.Item>
          ))}
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  );
}

function UserMenu() {
  const me = useMe();
  const { signOut } = useAuth();
  const [pw, setPw] = useState(false);
  return (
    <>
    <Dialog open={pw} onOpenChange={setPw} title="Change password" sub="At least 8 characters.">
      <PasswordForm onDone={() => setPw(false)} />
    </Dialog>
    <DM.Root>
      <DM.Trigger className="flex-none rounded-full outline-none lg:grid lg:size-[38px] lg:place-items-center lg:rounded-[9px] lg:border lg:border-line lg:text-muted lg:hover:bg-page" aria-label="Account">
        <Avatar initials={me.initials} owner={me.role === "owner"} className="lg:hidden" />
        <MoreHorizontal className="hidden size-[18px] lg:block" />
      </DM.Trigger>
      <DM.Portal>
        <DM.Content align="end" sideOffset={6} className="z-50 min-w-[220px] rounded-xl border border-line bg-white p-1.5 shadow-xl">
          <div className="px-3 py-2"><b className="block text-[13px]">{me.full_name}</b><span className="text-[11.5px] text-muted">{me.title || ROLE_LABEL[me.role]}{me.branch ? ` · ${branchLabel(me.branch)}` : ""}<br />{me.email}</span></div>
          <DM.Separator className="my-1 h-px bg-line" />
          <DM.Item onSelect={() => setPw(true)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-[13px] font-medium outline-none data-[highlighted]:bg-page"><KeyRound className="size-4" />Change password</DM.Item>
          <DM.Item onSelect={() => signOut()} className="flex items-center gap-2 rounded-lg px-3 py-2 text-[13px] font-medium text-bad outline-none data-[highlighted]:bg-bad-pale"><LogOut className="size-4" />Sign out</DM.Item>
        </DM.Content>
      </DM.Portal>
    </DM.Root>
    </>
  );
}

/** "Head office · Valsad" stays as it is; a branch reads "Surat office". */
function branchPlace(b: string) { return /office/i.test(b) ? branchLabel(b) : `${b} office`; }
