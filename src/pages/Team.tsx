import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, MessageCircle, Plus, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { act, api, type InviteResult, type Me, type Profile, type RosterRow } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { BRANCHES, branchLabel, PRODUCTS, ROLE_LABEL, productTag, type Role } from "@/lib/config";
import { dateOf, timeOf, todayISO } from "@/lib/format";
import { Page } from "@/components/shell";
import { Avatar, Button, Card, Chip, Dialog, ErrorBox, Field, Input, Label, Loading, Select, Tag } from "@/components/ui";

const roleChoices = (me: Me, current?: Role | null) =>
  (Object.keys(ROLE_LABEL) as Role[]).filter((r) => me.role === "owner" || (r !== "owner" && r !== "admin") || r === current);

export default function Team() {
  const me = useMe();
  const qc = useQueryClient();
  const team = useQuery({ queryKey: ["team"], queryFn: api.team });
  const roster = useQuery({ queryKey: ["roster"], queryFn: api.roster });
  const att = useQuery({ queryKey: ["attendance-day", todayISO()], queryFn: () => api.attendanceOn(todayISO()) });
  const [adding, setAdding] = useState<RosterRow | "new" | null>(null);
  const [editing, setEditing] = useState<Profile | null>(null);
  const [result, setResult] = useState<InviteResult | null>(null);

  const titleOf = useMemo(() => new Map((roster.data ?? []).filter((r) => r.profile_id).map((r) => [r.profile_id!, r])), [roster.data]);
  const notAdded = (roster.data ?? []).filter((r) => r.needs_login && !r.profile_id);
  const noLogin = (roster.data ?? []).filter((r) => !r.needs_login);

  async function set(p: Profile, patch: Record<string, unknown>, done: string) {
    try { await act.setMember(p.id, patch); await qc.invalidateQueries(); toast.success(done); }
    catch (e) { toast.error((e as Error).message); }
  }

  return (
    <Page title="Team" search={false} extra={<Button size="sm" variant="primary" onClick={() => setAdding("new")}><Plus className="size-4" />Add someone</Button>}>
      <div className="mx-auto flex max-w-5xl flex-col gap-4">
        <Card className="border-sky-line bg-sky-pale p-4 text-[12.5px] leading-relaxed text-sky-ink">
          <b>Adding someone:</b> press <b>Add</b> next to their name and type their email. You get a temporary password to give them
          (copy it, or send it on WhatsApp). The first time they sign in they set their own password. Role, branch and designation are already filled in.
        </Card>

        {team.isLoading ? <Loading /> : team.error ? <ErrorBox error={team.error} /> : (
          <section>
            <Label className="mb-2 block">On the CRM · {team.data!.filter((p) => p.is_active).length} active</Label>
            <Card className="overflow-hidden">
              {team.data!.map((p) => {
                const a = att.data?.find((x) => x.user_id === p.id);
                const self = p.id === me.id;
                const locked = me.role !== "owner" && (p.role === "owner" || p.role === "admin");
                const title = p.title || titleOf.get(p.id)?.title || "";
                return (
                  <div key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-[18px] py-3 first:border-t-0">
                    <Avatar initials={p.initials} owner={p.role === "owner"} />
                    <div className="min-w-[200px] flex-1">
                      <div className="flex flex-wrap items-center gap-1.5"><b>{p.full_name}</b>{self && <Chip tone="navy">You</Chip>}
                        {!p.is_active && <Chip tone="sky">No access · waiting</Chip>}
                        {p.product_scope.length > 0 && <Chip tone="blue">Sees all {p.product_scope.map(productTag).join(", ")} leads</Chip>}</div>
                      <div className="text-[12px] text-muted">{[title, p.branch && branchLabel(p.branch)].filter(Boolean).join(" · ") || "—"}</div>
                      <div className="text-[11.5px] text-muted">{p.email || "—"} · joined {dateOf(p.created_at)}</div>
                    </div>
                    <div>{p.is_active ? (a ? <Chip tone="green">In {timeOf(a.check_in_at)}{a.place ? ` · ${a.place}` : ""}</Chip> : <Chip tone="grey">Not checked in</Chip>) : null}</div>
                    <Select value={p.role} disabled={self || locked} className="h-[34px] w-[140px] py-0 text-[12.5px]" aria-label={`Role of ${p.full_name}`}
                      onChange={(e) => set(p, { role: e.target.value as Role }, `${p.full_name} is now ${ROLE_LABEL[e.target.value as Role]}`)}>
                      {roleChoices(me, p.role).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                    </Select>
                    <div className="flex gap-1.5">
                      {!locked && <Button size="sm" onClick={() => setEditing(p)}>Edit</Button>}
                      {!self && !locked && (p.is_active
                        ? <Button size="sm" variant="danger" onClick={() => set(p, { is_active: false }, `${p.full_name} switched off`)}>Switch off</Button>
                        : <Button size="sm" variant="go" onClick={() => set(p, { is_active: true }, `${p.full_name} can sign in now`)}>Switch on</Button>)}
                    </div>
                  </div>
                );
              })}
            </Card>
          </section>
        )}

        {roster.error ? <ErrorBox error={roster.error} /> : notAdded.length > 0 && (
          <section>
            <Label className="mb-2 block">Not added yet · {notAdded.length}</Label>
            <Card className="overflow-hidden">
              {notAdded.map((r) => {
                const blocked = me.role !== "owner" && (r.role === "owner" || r.role === "admin");
                return (
                  <div key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line px-[18px] py-3 first:border-t-0">
                    <Avatar initials={r.full_name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase()} className="opacity-50" />
                    <div className="min-w-[200px] flex-1">
                      <b>{r.full_name}</b>
                      <div className="text-[12px] text-muted">{[r.title, r.branch && branchLabel(r.branch)].filter(Boolean).join(" · ") || "—"}</div>
                      <div className="text-[11.5px] text-muted">{r.email || "No email yet"}</div>
                    </div>
                    {r.role ? <Chip tone="navy">{ROLE_LABEL[r.role]}</Chip> : <Chip tone="amber">Role not set</Chip>}
                    {r.product_scope.length > 0 && <Chip tone="blue">Sees all {r.product_scope.map(productTag).join(", ")} leads</Chip>}
                    {blocked ? <span className="text-[12px] text-muted">Owner adds</span>
                      : <Button size="sm" variant="go" onClick={() => setAdding(r)}><UserPlus className="size-4" />Add</Button>}
                  </div>
                );
              })}
            </Card>
          </section>
        )}

        {noLogin.length > 0 && (
          <div className="text-[12px] text-muted"><b>On the team, no CRM login:</b> {noLogin.map((r) => `${r.full_name}${r.title ? ` (${r.title})` : ""}`).join(", ")}.</div>
        )}
        <div className="text-[12px] leading-relaxed text-muted">
          <b>Owner</b>: everything, approves investments. <b>Admin</b>: everything except approvals and changing owners/admins; gets enquiry-form leads.
          <b> Caller / RM</b>: only their own leads (associates too). <b>Back office</b>: leads at Proposal and Invested, for KYC and paperwork; no sales numbers.
          <b> Sees all … leads</b>: can also read everyone's leads for those products, without changing them (the loans head).
        </div>
      </div>

      {adding && <MemberDialog me={me} roster={adding === "new" ? null : adding} onClose={() => setAdding(null)}
        onAdded={async (r) => { setAdding(null); await qc.invalidateQueries(); if (r.linked) toast.success(`${r.full_name} is set up.`); else setResult(r); }} />}
      {editing && <MemberDialog me={me} profile={editing} onClose={() => setEditing(null)}
        onSaved={async () => { setEditing(null); await qc.invalidateQueries(); toast.success("Saved"); }} />}
      {result && <PasswordDialog r={result} onClose={() => setResult(null)} />}
    </Page>
  );
}

/** Add from the list (email only), add someone new, or edit a person already on the CRM. */
function MemberDialog({ me, roster, profile, onClose, onAdded, onSaved }: {
  me: Me; roster?: RosterRow | null; profile?: Profile; onClose: () => void;
  onAdded?: (r: InviteResult) => void; onSaved?: () => void;
}) {
  const src = profile ?? roster;
  const [name, setName] = useState(src?.full_name ?? "");
  const [email, setEmail] = useState(roster?.email ?? "");
  const [role, setRole] = useState<Role | "">(src?.role ?? "");
  const [branch, setBranch] = useState(src?.branch ?? BRANCHES[0] ?? "");
  const [title, setTitle] = useState(src?.title ?? "");
  const [scope, setScope] = useState<string[]>(src?.product_scope ?? []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const fromList = !!roster;

  async function save() {
    setErr(null);
    if (!profile && !/^\S+@\S+\.\S+$/.test(email.trim())) return setErr("Enter their email.");
    if (!fromList && name.trim().length < 2) return setErr("Enter the name.");
    if (!role) return setErr("Pick the role.");
    setBusy(true);
    try {
      if (profile) { await act.setMember(profile.id, { full_name: name, title, branch, product_scope: scope }); onSaved?.(); }
      else onAdded?.(await act.invite({ roster_id: roster?.id, full_name: name, email: email.trim(), role, branch, title, product_scope: scope }));
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={profile ? `Edit ${profile.full_name}` : fromList ? `Add ${roster!.full_name}` : "Add someone"}
      sub={profile ? "Name, designation, branch and what else they can see." : "Creates their sign-in. You'll get a temporary password to give them."}
      footer={<><Button className="flex-1" size="lg" onClick={onClose}>Cancel</Button>
        <Button className="flex-[2]" size="lg" variant={profile ? "primary" : "go"} busy={busy} onClick={save}>{profile ? "Save" : "Add and get password"}</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        {(!fromList || profile) && <Field label="Name" className="col-span-2"><Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></Field>}
        {!profile && <Field label="Email (they sign in with this)" className="col-span-2">
          <Input type="email" autoFocus={!roster?.email} inputMode="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={120} placeholder="name@example.com" /></Field>}
        {!profile && <Field label="Role">
          <Select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="">Pick…</option>
            {roleChoices(me, roster?.role).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </Select></Field>}
        <Field label="Branch" className={profile ? "col-span-2" : ""}>
          <Select value={branch} onChange={(e) => setBranch(e.target.value)}>
            {BRANCHES.map((b) => <option key={b} value={b}>{branchLabel(b)}</option>)}
          </Select></Field>
        <Field label="Designation" className="col-span-2"><Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="e.g. Relationship Executive" /></Field>
        <Field label="Also sees everyone's leads for (read only)" className="col-span-2" hint="Leave empty for most people. The loans head has LOAN.">
          <div className="flex flex-wrap gap-1.5">
            {PRODUCTS.map((p) => <Tag key={p.code} on={scope.includes(p.code)} onClick={() => setScope((s) => s.includes(p.code) ? s.filter((x) => x !== p.code) : [...s, p.code])}>{p.tag}</Tag>)}
          </div></Field>
      </div>
      {err && <div className="mt-3 rounded-lg bg-bad-pale px-3 py-2 text-[12.5px] font-medium text-bad">{err}</div>}
    </Dialog>
  );
}

function PasswordDialog({ r, onClose }: { r: InviteResult; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const msg = `Akta CRM sign-in\n${window.location.origin}\nEmail: ${r.email}\nTemporary password: ${r.temp_password}\nYou will set your own password the first time you sign in.`;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`${r.full_name} is added`} sub="This password is shown only once. Give it to them now."
      footer={<Button className="flex-1" size="lg" variant="primary" onClick={onClose}>Done</Button>}>
      <div className="rounded-xl border border-line bg-page p-4">
        <div className="text-[12px] text-muted">Email</div>
        <div className="font-semibold">{r.email}</div>
        <div className="mt-3 text-[12px] text-muted">Temporary password</div>
        <div className="select-all font-mono text-[22px] font-bold tracking-wider text-navy">{r.temp_password}</div>
      </div>
      <div className="mt-3 flex gap-2">
        <Button className="flex-1" onClick={async () => { await navigator.clipboard.writeText(msg); setCopied(true); }}>
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}{copied ? "Copied" : "Copy sign-in details"}</Button>
        <Button className="flex-1" variant="go" onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, "_blank", "noopener")}>
          <MessageCircle className="size-4" />Send on WhatsApp</Button>
      </div>
    </Dialog>
  );
}
