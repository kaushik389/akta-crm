import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { act, api, type Profile } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { ROLE_LABEL, type Role } from "@/lib/config";
import { dateOf, timeOf, todayISO } from "@/lib/format";
import { Page } from "@/components/shell";
import { Avatar, Button, Card, Chip, ErrorBox, Loading, Select } from "@/components/ui";

export default function Team() {
  const me = useMe();
  const qc = useQueryClient();
  const team = useQuery({ queryKey: ["team"], queryFn: api.team });
  const att = useQuery({ queryKey: ["attendance-day", todayISO()], queryFn: () => api.attendanceOn(todayISO()) });

  async function set(p: Profile, patch: Record<string, unknown>, done: string) {
    try { await act.setMember(p.id, patch); await qc.invalidateQueries(); toast.success(done); }
    catch (e) { toast.error((e as Error).message); }
  }

  return (
    <Page title="Team" search={false}>
      <div className="mx-auto flex max-w-4xl flex-col gap-4">
        <Card className="border-sky-line bg-sky-pale p-4 text-[12.5px] leading-relaxed text-sky-ink">
          <b>Adding someone:</b> in Supabase open <i>Authentication → Users → Invite user</i> and enter their email. When they sign in the first time
          they appear here as <b>Waiting</b>. Pick their role and switch them on. Nobody sees any lead until you do.
        </Card>
        {team.isLoading ? <Loading /> : team.error ? <ErrorBox error={team.error} /> : (
          <Card className="overflow-hidden">
            {team.data!.map((p) => {
              const a = att.data?.find((x) => x.user_id === p.id);
              const self = p.id === me.id;
              const locked = me.role !== "owner" && (p.role === "owner" || p.role === "admin");
              return (
                <div key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-[18px] py-3.5 first:border-t-0">
                  <Avatar initials={p.initials} owner={p.role === "owner"} />
                  <div className="min-w-[180px] flex-1">
                    <div className="flex items-center gap-2"><b>{p.full_name}</b>{self && <Chip tone="navy">You</Chip>}
                      {!p.is_active && <Chip tone="sky">No access · waiting</Chip>}</div>
                    <div className="text-[12px] text-muted">{p.email || "—"} · joined {dateOf(p.created_at)}</div>
                  </div>
                  <div className="text-[12px] text-muted">{p.is_active ? (a ? <Chip tone="green">In {timeOf(a.check_in_at)}{a.place ? ` · ${a.place}` : ""}</Chip> : <Chip tone="grey">Not checked in</Chip>) : null}</div>
                  <Select value={p.role} disabled={self || locked} className="h-[34px] w-[150px] py-0 text-[12.5px]" aria-label={`Role of ${p.full_name}`}
                    onChange={(e) => set(p, { role: e.target.value as Role }, `${p.full_name} is now ${ROLE_LABEL[e.target.value as Role]}`)}>
                    {(Object.keys(ROLE_LABEL) as Role[]).filter((r) => me.role === "owner" || (r !== "owner" && r !== "admin") || r === p.role)
                      .map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                  </Select>
                  {!self && !locked && (p.is_active
                    ? <Button size="sm" variant="danger" onClick={() => set(p, { is_active: false }, `${p.full_name} switched off`)}>Switch off</Button>
                    : <Button size="sm" variant="go" onClick={() => set(p, { is_active: true }, `${p.full_name} can sign in now`)}>Switch on</Button>)}
                </div>
              );
            })}
          </Card>
        )}
        <div className="text-[12px] leading-relaxed text-muted">
          <b>Owner</b>: everything, approves investments. <b>Admin</b>: everything except approvals and changing owners/admins; gets enquiry-form leads.
          <b> Caller / RM</b>: only their own leads. <b>Back office</b>: leads at Proposal and Invested, for KYC and paperwork; no sales numbers.
        </div>
      </div>
    </Page>
  );
}
