-- Akta Wealth CRM · 5 · team sign-in, lead edits, alerts read.
--
-- Sign-in: the owner invites people from Supabase (Authentication → Users → Invite).
-- The very first person to sign in becomes the owner. Everyone after that starts as an
-- inactive caller and sees nothing until the owner (or an admin) approves them in Team.

alter table public.profiles add column if not exists email text not null default '';
alter table public.lead_alerts add column if not exists seen_at timestamptz;

create function public._initials(p_name text) returns text
language sql immutable set search_path = public as $$
  select upper(left(string_agg(left(w, 1), '' order by n), 2))
    from unnest(regexp_split_to_array(btrim(coalesce(p_name, '')), '\s+')) with ordinality as t(w, n)
   where w <> ''
$$;

create function public._on_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare is_first boolean; nm text;
begin
  perform pg_advisory_xact_lock(hashtext('akta_profiles_first'));
  is_first := not exists (select 1 from public.profiles);
  nm := coalesce(nullif(btrim(new.raw_user_meta_data->>'full_name'), ''), split_part(coalesce(new.email, ''), '@', 1), 'New person');
  insert into public.profiles (id, full_name, initials, email, role, is_active)
  values (new.id, left(nm, 80), public._initials(nm), coalesce(new.email, ''),
          case when is_first then 'owner' else 'caller' end::public.app_role, is_first)
  on conflict (id) do nothing;
  return new;
end $$;

create trigger akta_on_auth_user_created after insert on auth.users
  for each row execute function public._on_new_user();

-- Who am I, even before approval (the policy on profiles hides inactive people from themselves).
create function public.me() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', p.id, 'full_name', p.full_name, 'initials', p.initials, 'email', p.email,
                            'role', p.role, 'is_active', p.is_active, 'sells', p.sells,
                            'can_approve', public.can_approve())
    from public.profiles p where p.id = auth.uid()
$$;

-- Team screen. Managers approve people and set roles. Only the owner hands out owner/admin,
-- or changes an owner/admin. Nobody switches themselves off, and the last owner stays.
create function public.set_member(p_user uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public._uid(); t public.profiles; new_role public.app_role; new_active boolean; nm text;
begin
  if not public.is_manager() then raise exception 'Only the owner or an admin can change the team.' using errcode = '42501'; end if;
  select * into t from public.profiles where id = p_user for update;
  if not found then raise exception 'Person not found.' using errcode = 'P0002'; end if;

  new_role := coalesce(nullif(p->>'role', '')::public.app_role, t.role);
  new_active := coalesce((p->>'is_active')::boolean, t.is_active);
  nm := coalesce(nullif(public._clean(p->>'full_name', 80), ''), t.full_name);

  if public.my_role() <> 'owner' and (t.role in ('owner','admin') or new_role in ('owner','admin')) then
    raise exception 'Only the owner can change owners and admins.' using errcode = '42501';
  end if;
  if p_user = me and (not new_active or new_role <> t.role) then
    perform public._bad('You cannot switch off or change your own role.');
  end if;
  if t.role = 'owner' and (new_role <> 'owner' or not new_active)
     and not exists (select 1 from public.profiles where role = 'owner' and is_active and id <> p_user) then
    perform public._bad('There must always be one active owner.');
  end if;

  update public.profiles set full_name = nm, initials = public._initials(nm), role = new_role, is_active = new_active,
         sells = coalesce((p->>'sells')::boolean, sells)
   where id = p_user;
  perform public._audit('set_member', 'profile', p_user::text,
                        jsonb_build_object('role', new_role, 'is_active', new_active));
  return jsonb_build_object('ok', true);
end $$;

-- Edit a lead's details. Only the fields sent are changed. A next step set here is a person's.
create function public.update_lead(p_lead bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.leads := public._lead_for_write(p_lead); prods text[]; nat date;
begin
  if p ? 'name' and length(public._clean(p->>'name', 80)) < 2 then perform public._bad('Name is required.'); end if;
  if p ? 'heat' and coalesce(p->>'heat', '') not in ('', 'hot', 'warm', 'cold') then perform public._bad('Unknown heat.'); end if;
  if p ? 'products' then
    select coalesce(array_agg(c), '{}') into prods from jsonb_array_elements_text(coalesce(p->'products', '[]'::jsonb)) c
     where public.product(c) is not null;
  end if;
  if p ? 'next_step_at' then
    nat := nullif(p->>'next_step_at', '')::date;
    if nat is not null and nat < public.local_today() then perform public._bad('The next-step date is in the past.'); end if;
  end if;

  update public.leads set
    name              = case when p ? 'name' then public._clean(p->>'name', 80) else name end,
    city              = case when p ? 'city' then public._clean(p->>'city', 60) else city end,
    occupation        = case when p ? 'occupation' then public._clean(p->>'occupation', 60) else occupation end,
    heat              = case when p ? 'heat' then nullif(p->>'heat', '') else heat end,
    products_interest = case when p ? 'products' then prods else products_interest end,
    risk_profile      = case when p ? 'risk_profile' then public._clean(p->>'risk_profile', 40) else risk_profile end,
    next_step         = case when p ? 'next_step' then public._clean(p->>'next_step', 120) else next_step end,
    next_step_at      = case when p ? 'next_step_at' then nat else next_step_at end,
    next_step_by_person_at = case when p ? 'next_step' or p ? 'next_step_at' then now() else next_step_by_person_at end,
    updated_at        = now()
  where id = p_lead;
  perform public._audit('update_lead', 'lead', p_lead::text, p - 'phone' - 'email');
  return jsonb_build_object('ok', true);
end $$;

-- A note without a call (a meeting, a WhatsApp chat...).
create function public.add_note(p_lead bigint, p_note text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.leads := public._lead_for_write(p_lead); n text := public._clean(p_note, 2000); nid bigint;
begin
  if n = '' then perform public._bad('Write the note.'); end if;
  insert into public.lead_notes (lead_id, by_user, outcome, note) values (l.id, auth.uid(), 'note', n) returning id into nid;
  update public.leads set updated_at = now() where id = l.id;
  return jsonb_build_object('id', nid);
end $$;

create function public.alerts_seen() returns jsonb
language sql security definer set search_path = public as $$
  with u as (update public.lead_alerts set seen_at = now() where user_id = auth.uid() and seen_at is null returning 1)
  select jsonb_build_object('seen', (select count(*) from u))
$$;

grant execute on function public.me(), public.set_member(uuid, jsonb), public.update_lead(bigint, jsonb),
  public.add_note(bigint, text), public.alerts_seen()
  to authenticated;
