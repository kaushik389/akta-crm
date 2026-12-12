-- Akta Wealth CRM · 7 · the real team.
--
-- * Designation and branch on every person (Head office, Surat, Bardoli, Silvassa, Valsad, Pardi).
-- * The team list (config/team.json → seed/team.sql): the owner adds a person by typing only
--   their email. The `invite` edge function creates the sign-in with a temporary password,
--   and the person must set their own password the first time they sign in.
-- * A person can also see everyone's leads for some products, read only (the loans head: LOAN).
-- Only adds: no rows change, no data is removed.

alter table public.profiles add column if not exists title text not null default '';
alter table public.profiles add column if not exists branch text not null default '';
alter table public.profiles add column if not exists product_scope text[] not null default '{}';
alter table public.profiles add column if not exists must_change_password boolean not null default false;

create table public.team_roster (
  id            bigint generated always as identity primary key,
  full_name     text not null unique,
  title         text not null default '',
  branch        text not null default '',
  role          public.app_role,                 -- null: decided when the person is added
  product_scope text[] not null default '{}',
  needs_login   boolean not null default true,   -- false: on the team, not in the CRM (office staff)
  email         text unique,                     -- lowercase; set when the person is added
  profile_id    uuid unique references public.profiles(id) on delete set null,
  added_by      uuid references public.profiles(id) on delete set null,
  added_at      timestamptz,
  created_at    timestamptz not null default now()
);
alter table public.team_roster enable row level security;
create policy "managers see the team list" on public.team_roster for select to authenticated
  using (public.is_manager());
grant select on public.team_roster to authenticated;

create function public._branch_ok(p_branch text) returns boolean
language sql stable set search_path = public as $$
  select coalesce(p_branch, '') = ''
      or exists (select 1 from jsonb_array_elements_text(coalesce(public.cfg()->'team'->'branches', '[]'::jsonb)) b where b = p_branch)
$$;

create function public._scope_clean(p jsonb) returns text[]
language sql stable set search_path = public as $$
  select coalesce(array_agg(distinct c order by c), '{}') from jsonb_array_elements_text(coalesce(p, '[]'::jsonb)) c
   where public.product(c) is not null
$$;

-- The same rules as the Team screen: managers only; only the owner hands out or changes
-- owner/admin; nobody changes their own role or switches themselves off; one owner stays.
create function public._check_member_change(t public.profiles, new_role public.app_role, new_active boolean) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_manager() then raise exception 'Only the owner or an admin can change the team.' using errcode = '42501'; end if;
  if public.my_role() <> 'owner' and (t.role in ('owner','admin') or new_role in ('owner','admin')) then
    raise exception 'Only the owner can change owners and admins.' using errcode = '42501';
  end if;
  if t.id = auth.uid() and (not new_active or new_role <> t.role) then
    perform public._bad('You cannot switch off or change your own role.');
  end if;
  if t.role = 'owner' and (new_role <> 'owner' or not new_active)
     and not exists (select 1 from public.profiles where role = 'owner' and is_active and id <> t.id) then
    perform public._bad('There must always be one active owner.');
  end if;
end $$;

create or replace function public.set_member(p_user uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare t public.profiles; new_role public.app_role; new_active boolean; nm text; br text; ttl text; sc text[];
begin
  if not public.is_manager() then raise exception 'Only the owner or an admin can change the team.' using errcode = '42501'; end if;
  select * into t from public.profiles where id = p_user for update;
  if not found then raise exception 'Person not found.' using errcode = 'P0002'; end if;

  new_role := coalesce(nullif(p->>'role', '')::public.app_role, t.role);
  new_active := coalesce((p->>'is_active')::boolean, t.is_active);
  nm  := coalesce(nullif(public._clean(p->>'full_name', 80), ''), t.full_name);
  ttl := case when p ? 'title' then public._clean(p->>'title', 80) else t.title end;
  br  := case when p ? 'branch' then public._clean(p->>'branch', 40) else t.branch end;
  sc  := case when p ? 'product_scope' then public._scope_clean(p->'product_scope') else t.product_scope end;
  if not public._branch_ok(br) then perform public._bad('Unknown branch.'); end if;
  perform public._check_member_change(t, new_role, new_active);

  update public.profiles set full_name = nm, initials = public._initials(nm), role = new_role, is_active = new_active,
         title = ttl, branch = br, product_scope = sc, sells = coalesce((p->>'sells')::boolean, sells)
   where id = p_user;
  perform public._audit('set_member', 'profile', p_user::text,
                        jsonb_build_object('role', new_role, 'is_active', new_active, 'branch', br, 'product_scope', sc));
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.me() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', p.id, 'full_name', p.full_name, 'initials', p.initials, 'email', p.email,
                            'role', p.role, 'is_active', p.is_active, 'sells', p.sells,
                            'title', p.title, 'branch', p.branch, 'product_scope', p.product_scope,
                            'must_change_password', p.must_change_password,
                            'can_approve', public.can_approve())
    from public.profiles p where p.id = auth.uid()
$$;

-- Step 1 of adding someone, as the signed-in manager (called by the invite edge function).
-- Saves the email on the team list. If that email already has a sign-in (an owner who signed
-- in before the list existed), it links them and applies the details at once: {linked: true}.
create function public.prepare_invite(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r public.team_roster; t public.profiles;
  em text := lower(btrim(coalesce(p->>'email', '')));
  nm text; new_role public.app_role; br text; ttl text; sc text[];
begin
  if not public.is_manager() then raise exception 'Only the owner or an admin can add people.' using errcode = '42501'; end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(em) > 120 then perform public._bad('Enter a valid email.'); end if;

  if nullif(p->>'roster_id', '') is not null then
    select * into r from public.team_roster where id = (p->>'roster_id')::bigint for update;
    if not found then raise exception 'Not on the team list.' using errcode = 'P0002'; end if;
    if r.profile_id is not null then perform public._bad(r.full_name || ' is already added.'); end if;
  end if;
  nm  := coalesce(nullif(public._clean(p->>'full_name', 80), ''), r.full_name);
  if coalesce(length(nm), 0) < 2 then perform public._bad('Enter the name.'); end if;
  new_role := coalesce(nullif(p->>'role', '')::public.app_role, r.role);
  if new_role is null then perform public._bad('Pick the role.'); end if;
  ttl := case when p ? 'title' then public._clean(p->>'title', 80) else coalesce(r.title, '') end;
  br  := case when p ? 'branch' then public._clean(p->>'branch', 40) else coalesce(r.branch, '') end;
  sc  := case when p ? 'product_scope' then public._scope_clean(p->'product_scope') else coalesce(r.product_scope, '{}') end;
  if not public._branch_ok(br) then perform public._bad('Unknown branch.'); end if;
  if public.my_role() <> 'owner' and new_role in ('owner','admin') then
    raise exception 'Only the owner can add owners and admins.' using errcode = '42501';
  end if;
  if exists (select 1 from public.team_roster where email = em and id is distinct from r.id) then
    perform public._bad('That email is already on the team list.');
  end if;

  if r.id is null then
    if exists (select 1 from public.team_roster where full_name = nm) then
      perform public._bad(nm || ' is already on the team list. Use Add on that row.');
    end if;
    insert into public.team_roster (full_name, title, branch, role, product_scope)
    values (nm, ttl, br, new_role, sc) returning * into r;
  end if;
  update public.team_roster set full_name = nm, title = ttl, branch = br, role = new_role, product_scope = sc,
         email = em, added_by = auth.uid() where id = r.id;

  select * into t from public.profiles where lower(email) = em for update;
  if found then
    perform public._check_member_change(t, new_role, true);
    update public.profiles set full_name = nm, initials = public._initials(nm), role = new_role, is_active = true,
           title = ttl, branch = br, product_scope = sc where id = t.id;
    update public.team_roster set profile_id = t.id, added_at = now() where id = r.id;
    perform public._audit('add_member', 'profile', t.id::text, jsonb_build_object('role', new_role, 'linked', true));
    return jsonb_build_object('linked', true, 'roster_id', r.id, 'full_name', nm, 'email', em);
  end if;
  return jsonb_build_object('linked', false, 'roster_id', r.id, 'full_name', nm, 'email', em);
end $$;

-- Step 2, service role only: the edge function created the sign-in; give it the list's details.
-- Only this path switches a new sign-in on, so signing up with a listed email does nothing.
create function public.finish_invite(p_roster bigint, p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r public.team_roster;
begin
  select * into r from public.team_roster where id = p_roster for update;
  if not found or r.email is null or r.profile_id is not null then perform public._bad('Nothing to finish.'); end if;
  update public.profiles set full_name = r.full_name, initials = public._initials(r.full_name), email = r.email,
         role = coalesce(r.role, 'caller'), is_active = true, title = r.title, branch = r.branch,
         product_scope = r.product_scope, must_change_password = true
   where id = p_user and lower(email) = r.email;
  if not found then perform public._bad('The new sign-in was not found.'); end if;
  update public.team_roster set profile_id = p_user, added_at = now() where id = r.id;
  insert into public.audit_log (by_user, action, entity, entity_id, detail)
  values (r.added_by, 'add_member', 'profile', p_user::text, jsonb_build_object('role', r.role, 'branch', r.branch));
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.finish_invite(bigint, uuid) from public, anon, authenticated;
grant execute on function public.finish_invite(bigint, uuid) to service_role;

create function public.password_changed() returns jsonb
language sql security definer set search_path = public as $$
  update public.profiles set must_change_password = false where id = auth.uid();
  select jsonb_build_object('ok', true)
$$;

-- Read-only view of everyone's leads for the products in a person's scope (the loans head
-- sees every lead interested in, or proposed, a loan). Writing still needs the lead to be theirs.
create function public.lead_in_product_scope(p_lead bigint, p_products text[]) returns boolean
language sql stable security definer set search_path = public as $$
  with me as (select product_scope s from public.profiles where id = auth.uid() and is_active and cardinality(product_scope) > 0)
  select exists (select 1 from me where p_products && me.s
                    or exists (select 1 from public.investments i where i.lead_id = p_lead and i.product_code = any (me.s)))
$$;
alter policy "leads in scope" on public.leads
  using (public.lead_in_scope(owner_id, stage) or public.lead_in_product_scope(id, products_interest));

-- Leads list: the owner's branch, for the branch filter.
create or replace view public.leads_list with (security_invoker = true) as
select l.id, l.name, l.city, l.occupation, l.stage, l.source, l.owner_id,
       p.full_name as owner_name, p.initials as owner_initials,
       l.heat, l.products_interest, l.next_step, l.next_step_at, l.last_contact_at, l.last_contact_how,
       l.ai_read, l.summary, l.kyc_status, l.risk_profile, l.phone_last4, l.batch, l.referred_by,
       l.stage_changed_at, l.created_at,
       (l.next_step_at is not null and l.next_step_at < public.local_today()
        and l.stage not in ('invested','lost')) as overdue,
       inv.id as open_investment_id, inv.product_code as open_product, inv.amount as open_amount,
       case when l.next_step_at is not null and l.next_step_at < public.local_today()
                 and l.stage not in ('invested','lost') then 0 else 1 end as prio_overdue,
       case l.stage when 'proposal' then 0 when 'meeting' then 1 when 'talking' then 2 when 'new' then 3
                    when 'not_now' then 4 when 'invested' then 5 else 6 end as prio_stage,
       case l.heat when 'hot' then 0 when 'warm' then 1 when 'cold' then 2 else 3 end as prio_heat,
       coalesce(p.branch, '') as owner_branch
  from public.leads l
  left join public.profiles p on p.id = l.owner_id
  left join lateral (select i.id, i.product_code, i.amount from public.investments i
                      where i.lead_id = l.id and i.status = 'open' order by i.id desc limit 1) inv on true;

grant execute on function public.prepare_invite(jsonb), public.password_changed(),
  public.lead_in_product_scope(bigint, text[]) to authenticated;
