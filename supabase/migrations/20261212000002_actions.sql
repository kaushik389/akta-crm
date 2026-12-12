-- Akta Wealth CRM · 2 of 3 · every write, as database functions.
--
-- The browser cannot insert or update tables directly. It calls these functions
-- (Supabase RPC). Each one checks the signed-in person's scope first.
-- Error codes, as the API answers them:
--   42501 -> 403 (not yours / not allowed)   23505 -> 409 (duplicate)
--   P0001 -> 400 (bad input)                 P0002 -> 404 (not found)

-- ---------------------------------------------------------------- small helpers
create function public._uid() returns uuid
language plpgsql stable set search_path = public as $$
begin
  if auth.uid() is null or public.my_role() is null then
    raise exception 'Please sign in.' using errcode = '42501';
  end if;
  return auth.uid();
end $$;

create function public._bad(msg text) returns void
language plpgsql as $$ begin raise exception '%', msg using errcode = 'P0001'; end $$;

create function public._phone10(raw text) returns text
language sql immutable as $$
  select right(regexp_replace(coalesce(raw, ''), '\D', '', 'g'), 10)
$$;

create function public._clean(raw text, max_len int) returns text
language sql immutable as $$
  select left(btrim(regexp_replace(regexp_replace(coalesce(raw, ''), '[\x00-\x1f\x7f]', ' ', 'g'), '\s+', ' ', 'g')), max_len)
$$;

create function public._audit(p_action text, p_entity text, p_id text, p_detail jsonb default '{}'::jsonb) returns void
language sql security definer set search_path = public as $$
  insert into public.audit_log (by_user, action, entity, entity_id, detail)
  values (auth.uid(), p_action, p_entity, p_id, coalesce(p_detail, '{}'::jsonb))
$$;

-- Fix 1 · the write check: the lead must be yours (owner/admin: any lead). Otherwise 403.
-- Not-found also answers 403 to non-managers, so ids cannot be probed.
create function public._lead_for_write(p_lead bigint) returns public.leads
language plpgsql security definer set search_path = public as $$
declare l public.leads;
begin
  perform public._uid();
  select * into l from public.leads where id = p_lead for update;
  if not found then
    if public.is_manager() then raise exception 'Lead not found.' using errcode = 'P0002'; end if;
    raise exception 'This lead is not yours.' using errcode = '42501';
  end if;
  if not (public.is_manager() or l.owner_id = auth.uid()) then
    raise exception 'This lead is not yours.' using errcode = '42501';
  end if;
  return l;
end $$;

-- Fix 3 · a product is valid when its code is in the settings. Price is never the test.
create function public._product_or_fail(p_code text) returns jsonb
language plpgsql stable set search_path = public as $$
declare p jsonb := public.product(p_code);
begin
  if p_code is null or p_code = '' or p is null then perform public._bad('Pick the product.'); end if;
  return p;
end $$;

create function public._set_stage(p_lead bigint, p_stage text, p_note text) returns void
language sql security definer set search_path = public as $$
  update public.leads set stage = p_stage, stage_changed_at = now(), updated_at = now() where id = p_lead;
  insert into public.stage_history (lead_id, stage, note, by_user) values (p_lead, p_stage, coalesce(p_note, ''), auth.uid());
$$;

create function public._open_investment(p_lead bigint) returns public.investments
language sql stable security definer set search_path = public as $$
  select * from public.investments where lead_id = p_lead and status = 'open' order by id desc limit 1
$$;

create function public._new_investment(p_lead bigint, p_code text, p_amount numeric) returns public.investments
language plpgsql security definer set search_path = public as $$
declare p jsonb := public._product_or_fail(p_code); inv public.investments;
begin
  if p_amount is null or p_amount <= 0 then perform public._bad('Enter the amount.'); end if;
  insert into public.investments (lead_id, product_code, product_name, kind, amount, list_amount, created_by)
  values (p_lead, p->>'code', p->>'name', p->>'kind', p_amount, coalesce((p->>'listAmount')::numeric, 0), auth.uid())
  returning * into inv;
  return inv;
end $$;

-- Fix 5 · a payment/investment entry. Someone who cannot approve records it as pending.
create function public._add_entry(p_inv bigint, p_amount numeric, p_on date, p_method text, p_note text) returns public.investment_entries
language plpgsql security definer set search_path = public as $$
declare e public.investment_entries; ok boolean := public.can_approve();
begin
  if p_amount is null or p_amount <= 0 then perform public._bad('Enter the amount invested.'); end if;
  insert into public.investment_entries (investment_id, amount, done_on, method, note, recorded_by, status, decided_by, decided_at)
  values (p_inv, p_amount, coalesce(p_on, public.local_today()), public._clean(p_method, 40), public._clean(p_note, 500),
          auth.uid(), case when ok then 'approved' else 'pending' end,
          case when ok then auth.uid() end, case when ok then now() end)
  returning * into e;
  if ok then update public.investments set status = 'won' where id = p_inv and status = 'open'; end if;
  return e;
end $$;

-- ---------------------------------------------------------------- stage moves
-- The one place a stage changes. Called by move_stage and after_call.
--   proposal : opens an investment (product + amount) unless one is open
--   invested : records the amount invested now; asks the product if nothing is open (fix 3)
--   not_now  : needs a "try again on" date; the lead returns to Today on it (fix 6)
--   lost     : closes open investments
create function public._apply_stage(l public.leads, p_stage text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  inv public.investments; e public.investment_entries; d date; note text := public._clean(p->>'note', 2000);
begin
  if p_stage not in ('new','talking','meeting','proposal','invested','not_now','lost') then
    perform public._bad('Unknown stage.');
  end if;

  if p_stage = 'proposal' then
    inv := public._open_investment(l.id);
    if inv.id is null then
      inv := public._new_investment(l.id, p->>'product', nullif(p->>'amount', '')::numeric);
    end if;

  elsif p_stage = 'invested' then
    inv := public._open_investment(l.id);
    if inv.id is null then
      inv := public._new_investment(l.id, p->>'product',
               coalesce(nullif(p->>'amount', '')::numeric, nullif(p->>'entry_amount', '')::numeric));
    end if;
    e := public._add_entry(inv.id, nullif(p->>'entry_amount', '')::numeric,
                           nullif(p->>'entry_on', '')::date, p->>'entry_method', note);

  elsif p_stage = 'not_now' then
    d := nullif(p->>'try_again_on', '')::date;
    if d is null then perform public._bad('Pick the date to try again.'); end if;
    if d <= public.local_today() then perform public._bad('The try-again date must be after today.'); end if;
    update public.leads set next_step = 'Call again', next_step_at = d, next_step_by_person_at = now() where id = l.id;
    if note = '' then note := 'Try again on ' || to_char(d, 'DD Mon YYYY'); end if;

  elsif p_stage = 'lost' then
    update public.investments set status = 'lost' where lead_id = l.id and status = 'open';
    update public.leads set next_step = '', next_step_at = null where id = l.id;
  end if;

  if p_stage <> l.stage then
    perform public._set_stage(l.id, p_stage, note);
  end if;
  return jsonb_build_object('stage', p_stage, 'investment_id', inv.id, 'entry_id', e.id, 'entry_status', e.status);
end $$;

create function public.move_stage(p_lead bigint, p_stage text, p jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.leads := public._lead_for_write(p_lead); r jsonb;
begin
  if p_stage = l.stage and p_stage <> 'invested' then perform public._bad('The lead is already in that stage.'); end if;
  r := public._apply_stage(l, p_stage, coalesce(p, '{}'::jsonb));
  perform public._audit('move_stage', 'lead', p_lead::text, jsonb_build_object('from', l.stage, 'to', p_stage));
  return r;
end $$;

-- ---------------------------------------------------------------- after the call (fix 4)
-- Outcomes and their stage moves:
--   interested     -> talking  (only forward from new / not now / lost)
--   meeting_fixed  -> meeting  (needs the meeting date)
--   call_back      -> no move, needs next step + date
--   proposal_sent  -> proposal (asks product + amount)
--   invested       -> invested (asks amount)
--   not_now        -> not_now  (asks a date)
--   not_interested -> lost     wrong_number -> lost     no_answer -> no move
create function public.after_call(p_lead bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  l public.leads := public._lead_for_write(p_lead);
  o text := coalesce(p->>'outcome', '');
  note text := public._clean(p->>'note', 2000);
  nstep text := public._clean(p->>'next_step', 120);
  nat date := nullif(p->>'next_step_at', '')::date;
  secs int := greatest(0, coalesce(nullif(p->>'seconds', '')::int, 0));
  tags text[];
  cid bigint := nullif(p->>'call_id', '')::bigint;
  conn boolean;
  target text;
  r jsonb := '{}'::jsonb;
begin
  if o not in ('interested','meeting_fixed','call_back','proposal_sent','invested','not_now','not_interested','wrong_number','no_answer') then
    perform public._bad('Pick how the call went.');
  end if;
  select coalesce(array_agg(t), '{}') into tags
    from (select public._clean(x, 40) t from jsonb_array_elements_text(coalesce(p->'tags', '[]'::jsonb)) x limit 8) s where t <> '';
  if o = 'call_back' and (nstep = '' or nat is null) then perform public._bad('Add the next step and its date.'); end if;
  if o = 'meeting_fixed' and nat is null then perform public._bad('Pick the meeting date.'); end if;
  if nat is not null and nat < public.local_today() then perform public._bad('The next-step date is in the past.'); end if;
  conn := o not in ('no_answer');

  -- The call itself. A call the phone app already logged is reused, never duplicated.
  if cid is not null then
    update public.calls set outcome = o, connected = conn, seconds = greatest(seconds, secs),
           user_id = coalesce(user_id, auth.uid())
     where id = cid and lead_id = p_lead;
    if not found then raise exception 'That call is not on this lead.' using errcode = '42501'; end if;
  else
    insert into public.calls (lead_id, user_id, seconds, connected, outcome, source, status)
    values (p_lead, auth.uid(), secs, conn, o, 'crm', 'done') returning id into cid;
  end if;

  insert into public.lead_notes (lead_id, call_id, by_user, outcome, note, tags, next_step, next_step_at)
  values (p_lead, cid, auth.uid(), o, note, tags, nstep, nat);

  target := case o
    when 'interested'     then case when l.stage in ('new','not_now','lost') then 'talking' end
    when 'meeting_fixed'  then case when l.stage in ('new','talking','not_now','lost') then 'meeting' end
    when 'proposal_sent'  then 'proposal'
    when 'invested'       then 'invested'
    when 'not_now'        then 'not_now'
    when 'not_interested' then 'lost'
    when 'wrong_number'   then 'lost'
  end;
  if target is not null and not (target = l.stage and target not in ('invested')) then
    r := public._apply_stage(l, target, p || jsonb_build_object('note',
           case when note <> '' then note
                when o = 'wrong_number' then 'Wrong number'
                when o = 'not_interested' then 'Not interested'
                else 'After the call' end));
  end if;

  -- A person's next step (not for Not now, which set its own; not for Lost).
  if o not in ('not_now','not_interested','wrong_number') and (nstep <> '' or nat is not null) then
    update public.leads set next_step = case when nstep <> '' then nstep when o = 'meeting_fixed' then 'Meeting' else next_step end,
           next_step_at = coalesce(nat, next_step_at), next_step_by_person_at = now()
     where id = p_lead;
  end if;

  update public.leads set last_contact_at = now(),
         last_contact_how = case when conn then 'Call' else 'Call · no answer' end, updated_at = now()
   where id = p_lead;

  return r || jsonb_build_object('ok', true, 'call_id', cid,
                                 'stage', (select stage from public.leads where id = p_lead));
end $$;

-- ---------------------------------------------------------------- investments and approval (fix 5)
create function public.record_entry(p_investment bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare inv public.investments; l public.leads; e public.investment_entries;
begin
  select * into inv from public.investments where id = p_investment;
  if not found then raise exception 'This investment is not yours.' using errcode = '42501'; end if;
  l := public._lead_for_write(inv.lead_id);
  if inv.status = 'lost' then perform public._bad('This investment was closed as lost.'); end if;
  e := public._add_entry(inv.id, nullif(p->>'amount', '')::numeric, nullif(p->>'done_on', '')::date, p->>'method', p->>'note');
  if l.stage <> 'invested' then perform public._set_stage(l.id, 'invested', 'Investment recorded'); end if;
  return jsonb_build_object('entry_id', e.id, 'status', e.status);
end $$;

create function public.decide_entry(p_entry bigint, p_approve boolean, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare e public.investment_entries; inv public.investments; why text := public._clean(p_reason, 300);
begin
  perform public._uid();
  if not public.can_approve() then raise exception 'Only an approver can decide this.' using errcode = '42501'; end if;
  select * into e from public.investment_entries where id = p_entry for update;
  if not found then raise exception 'Entry not found.' using errcode = 'P0002'; end if;
  if e.status <> 'pending' then perform public._bad('This entry was already decided.'); end if;
  select * into inv from public.investments where id = e.investment_id;

  if p_approve then
    update public.investment_entries set status = 'approved', decided_by = auth.uid(), decided_at = now(), reason = why where id = p_entry;
    update public.investments set status = 'won' where id = inv.id and status = 'open';
  else
    if why = '' then perform public._bad('Say why it is rejected.'); end if;
    update public.investment_entries set status = 'rejected', decided_by = auth.uid(), decided_at = now(), reason = why where id = p_entry;
    -- Back to Proposal (the kit's "Ready to pay"), unless other approved money already counts.
    if not exists (select 1 from public.investment_entries x join public.investments i on i.id = x.investment_id
                    where i.lead_id = inv.lead_id and x.status = 'approved') then
      update public.investments set status = 'open' where id = inv.id and status = 'won';
      perform public._set_stage(inv.lead_id, 'proposal', 'Investment rejected: ' || why);
    end if;
  end if;
  perform public._audit(case when p_approve then 'approve_entry' else 'reject_entry' end, 'investment_entry', p_entry::text,
                        jsonb_build_object('reason', why));
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- leads: add, reassign, KYC
create function public.add_lead(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me uuid := public._uid();
  nm text := public._clean(p->>'name', 80);
  ph text := public._clean(p->>'phone', 20);
  p10 text := public._phone10(p->>'phone');
  em text := lower(public._clean(p->>'email', 120));
  digits int := coalesce((public.cfg()->'locale'->>'phoneDigits')::int, 10);
  own uuid := me; new_id bigint; prods text[];
begin
  if public.my_role() = 'ops' then raise exception 'Ops cannot add sales leads.' using errcode = '42501'; end if;
  if length(nm) < 2 then perform public._bad('Name is required.'); end if;
  if length(p10) < digits and position('@' in em) = 0 then perform public._bad('Add a phone number or an email.'); end if;
  if length(p10) < digits then p10 := ''; end if;
  if (p10 <> '' and exists (select 1 from public.lead_contacts where phone10 = p10))
     or (em <> '' and exists (select 1 from public.lead_contacts where lower(email) = em)) then
    raise exception 'This person is already in Leads.' using errcode = '23505';
  end if;
  if public.is_manager() and nullif(p->>'owner_id', '') is not null then
    own := (p->>'owner_id')::uuid;
    if not exists (select 1 from public.profiles where id = own and is_active) then perform public._bad('Unknown owner.'); end if;
  end if;
  select coalesce(array_agg(c), '{}') into prods from jsonb_array_elements_text(coalesce(p->'products', '[]'::jsonb)) c
   where public.product(c) is not null;
  insert into public.leads (name, city, occupation, source, owner_id, products_interest, referred_by, phone_last4)
  values (nm, public._clean(p->>'city', 60), public._clean(p->>'occupation', 60),
          coalesce(nullif(public._clean(p->>'source', 60), ''), 'Added by hand'), own, prods,
          (select id from public.leads where id = nullif(p->>'referred_by', '')::bigint), right(p10, 4))
  returning id into new_id;
  insert into public.lead_contacts (lead_id, phone, phone10, email) values (new_id, ph, p10, em);
  insert into public.stage_history (lead_id, stage, note, by_user) values (new_id, 'new', 'Added by hand', me);
  return jsonb_build_object('id', new_id);
end $$;

create function public.reassign_lead(p_lead bigint, p_owner uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform public._uid();
  if not public.is_manager() then raise exception 'Only the owner or an admin can reassign.' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles where id = p_owner and is_active) then perform public._bad('Unknown person.'); end if;
  update public.leads set owner_id = p_owner, updated_at = now() where id = p_lead;
  if not found then raise exception 'Lead not found.' using errcode = 'P0002'; end if;
  perform public._audit('reassign', 'lead', p_lead::text, jsonb_build_object('to', p_owner));
  return jsonb_build_object('ok', true);
end $$;

-- Ops (and the lead's owner) keep KYC and risk profile up to date.
create function public.set_kyc(p_lead bigint, p_status text, p_risk text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.leads;
begin
  perform public._uid();
  select * into l from public.leads where id = p_lead;
  if not found or not (public.is_manager() or l.owner_id = auth.uid()
                       or (public.my_role() = 'ops' and l.stage in ('proposal','invested'))) then
    raise exception 'This lead is not in your list.' using errcode = '42501';
  end if;
  if p_status not in ('unknown','pending','verified') then perform public._bad('Unknown KYC status.'); end if;
  update public.leads set kyc_status = p_status, risk_profile = coalesce(public._clean(p_risk, 40), risk_profile), updated_at = now()
   where id = p_lead;
  perform public._audit('set_kyc', 'lead', p_lead::text, jsonb_build_object('status', p_status));
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- CSV import (fix 10)
-- The browser parses the CSV and sends rows as JSON: [{name, phone, email, city, source, stage, notes}].
-- The preview answers counts only (new / merge / skip), never names or numbers.
-- Duplicates inside one file count as merged.
create function public._sheet_stage(raw text) returns text
language sql immutable as $$
  select case
    when s in ('proposal','hot','ready','ready to pay','closing','proposal sent') then 'proposal'
    when s in ('meeting','meeting fixed','appointment','visit') then 'meeting'
    when s in ('talking','interested','call back','callback','called','warm','follow up','follow-up') then 'talking'
    when s in ('not now','later','cold','nurture') then 'not_now'
    when s in ('lost','not interested','wrong number','dead','junk','dnd') then 'lost'
    when s in ('invested','client','won','paid','converted','customer') then 'talking'
    else 'new' end
  from (select lower(btrim(coalesce(raw, ''))) s) x
$$;

create function public._import(p_rows jsonb, p_commit boolean, p_file text, p_source text, p_batch text, p_owner uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  r jsonb; nm text; p10 text; em text; existing bigint; new_id bigint; st text; raw_stage text; notes text;
  digits int := coalesce((public.cfg()->'locale'->>'phoneDigits')::int, 10);
  later int := coalesce((public.cfg()->'sales'->>'notNowDefaultDays')::int, 7);
  seen_p text[] := '{}'; seen_e text[] := '{}';
  n_new int := 0; n_merged int := 0; n_skipped int := 0;
begin
  perform public._uid();
  if not public.is_manager() then raise exception 'Only the owner or an admin can import.' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' then perform public._bad('Send the rows as a list.'); end if;
  if jsonb_array_length(p_rows) > 5000 then perform public._bad('Import at most 5,000 rows at a time.'); end if;

  for r in select * from jsonb_array_elements(p_rows) loop
    nm := public._clean(r->>'name', 80);
    p10 := public._phone10(r->>'phone'); if length(p10) < digits then p10 := ''; end if;
    em := lower(public._clean(r->>'email', 120)); if position('@' in em) = 0 then em := ''; end if;
    if nm = '' or (p10 = '' and em = '') then n_skipped := n_skipped + 1; continue; end if;

    select c.lead_id into existing from public.lead_contacts c
     where (p10 <> '' and c.phone10 = p10) or (em <> '' and lower(c.email) = em) limit 1;
    if existing is not null or (p10 <> '' and p10 = any(seen_p)) or (em <> '' and em = any(seen_e)) then
      n_merged := n_merged + 1;
      if p_commit and existing is not null then
        update public.lead_contacts set email = case when email = '' then em else email end where lead_id = existing;
        update public.leads set city = case when city = '' then public._clean(r->>'city', 60) else city end,
               batch = case when batch = '' then p_batch else batch end, updated_at = now() where id = existing;
        notes := public._clean(r->>'notes', 1000);
        if notes <> '' then
          insert into public.lead_notes (lead_id, by_user, outcome, note) values (existing, auth.uid(), 'import', notes);
        end if;
      end if;
    else
      n_new := n_new + 1;
      if p_commit then
        raw_stage := public._clean(r->>'stage', 40);
        st := public._sheet_stage(raw_stage);
        insert into public.leads (name, city, stage, source, owner_id, batch, phone_last4, next_step, next_step_at)
        values (nm, public._clean(r->>'city', 60), st,
                coalesce(nullif(public._clean(r->>'source', 60), ''), nullif(p_source, ''), 'Import'),
                p_owner, coalesce(p_batch, ''), right(p10, 4),
                case when st = 'not_now' then 'Call again' else '' end,
                case when st = 'not_now' then public.local_today() + later end)   -- fix 6: never parked forever
        returning id into new_id;
        insert into public.lead_contacts (lead_id, phone, phone10, email)
        values (new_id, public._clean(r->>'phone', 20), p10, em);
        insert into public.stage_history (lead_id, stage, note, by_user)
        values (new_id, st, 'Imported from ' || coalesce(nullif(p_file, ''), 'a file')
                || case when lower(raw_stage) in ('invested','client','won','paid','converted','customer')
                        then ' · sheet said "' || raw_stage || '": add the investment by hand' else '' end, auth.uid());
        notes := public._clean(r->>'notes', 1000);
        if notes <> '' then
          insert into public.lead_notes (lead_id, by_user, outcome, note) values (new_id, auth.uid(), 'import', notes);
        end if;
      end if;
    end if;
    if p10 <> '' then seen_p := seen_p || p10; end if;
    if em <> '' then seen_e := seen_e || em; end if;
  end loop;

  if p_commit then
    insert into public.import_batches (file, source, batch, added, merged, skipped, by_user)
    values (coalesce(p_file, ''), coalesce(p_source, ''), coalesce(p_batch, ''), n_new, n_merged, n_skipped, auth.uid());
    perform public._audit('import', 'leads', coalesce(p_file, ''), jsonb_build_object('new', n_new, 'merged', n_merged, 'skipped', n_skipped));
  end if;
  return jsonb_build_object('rows', jsonb_array_length(p_rows), 'new', n_new, 'merged', n_merged, 'skipped', n_skipped);
end $$;

create function public.import_preview(p_rows jsonb) returns jsonb
language sql security definer set search_path = public as $$
  select public._import(p_rows, false, null, null, null, null)
$$;

create function public.import_commit(p_rows jsonb, p_file text, p_source text, p_batch text, p_owner uuid default null) returns jsonb
language sql security definer set search_path = public as $$
  select public._import(p_rows, true, p_file, p_source, p_batch, p_owner)
$$;

-- ---------------------------------------------------------------- attendance (from IPC)
create function public.check_in(p_place text default '') returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public._uid(); a public.attendance;
begin
  insert into public.attendance (user_id, day, place) values (me, public.local_today(), public._clean(p_place, 60))
  on conflict (user_id, day) do nothing;
  select * into a from public.attendance where user_id = me and day = public.local_today();
  return jsonb_build_object('day', a.day, 'check_in_at', a.check_in_at, 'place', a.place);
end $$;

create function public.check_out() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public._uid();
begin
  update public.attendance set check_out_at = now() where user_id = me and day = public.local_today();
  if not found then perform public._bad('Check in first.'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------- Call and WhatsApp (fix 8)
-- The browser gets a one-time token, never the number. It opens
-- /functions/v1/dial?t=<token>, which answers 302 to tel: or wa.me.
create function public.dial_token(p_lead bigint, p_kind text default 'tel') returns jsonb
language plpgsql security definer set search_path = public as $$
declare me uuid := public._uid(); l public.leads; t uuid;
begin
  select * into l from public.leads where id = p_lead;
  if not found or not public.lead_in_scope(l.owner_id, l.stage) then
    raise exception 'This lead is not in your list.' using errcode = '42501';
  end if;
  if p_kind not in ('tel','wa') then perform public._bad('Unknown kind.'); end if;
  if not exists (select 1 from public.lead_contacts where lead_id = p_lead and phone10 <> '') then
    perform public._bad('This lead has no phone number.');
  end if;
  delete from public.dial_tokens where created_at < now() - interval '1 day';
  insert into public.dial_tokens (lead_id, user_id, kind) values (p_lead, me, p_kind) returning token into t;
  return jsonb_build_object('token', t);
end $$;

-- Server only (service role): turns a token into the number, once, within 2 minutes.
create function public.consume_dial_token(p_token uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare d public.dial_tokens; c public.lead_contacts;
begin
  update public.dial_tokens set used_at = now()
   where token = p_token and used_at is null and created_at > now() - interval '2 minutes'
  returning * into d;
  if not found then return null; end if;
  select * into c from public.lead_contacts where lead_id = d.lead_id;
  return jsonb_build_object('kind', d.kind, 'phone10', c.phone10,
                            'country_code', coalesce(public.cfg()->'locale'->>'countryCode', ''));
end $$;

-- ---------------------------------------------------------------- public enquiry form (fix 9)
-- Server only. The edge function has already checked method, size and honeypot.
create function public.enquiry_allow(p_visitor text) returns text
language plpgsql security definer set search_path = public as $$
declare
  lim jsonb := coalesce(public.cfg()->'enquiry'->'limits', '{}'::jsonb);
  per_hour int := coalesce((lim->>'perVisitorPerHour')::int, 5);
  per_day int := coalesce((lim->>'totalPerDay')::int, 300);
begin
  perform pg_advisory_xact_lock(hashtext('enquiry_hits'));
  delete from public.enquiry_hits where at < now() - interval '2 days';
  if (select count(*) from public.enquiry_hits where visitor = p_visitor and at > now() - interval '1 hour') >= per_hour then
    return 'visitor';
  end if;
  if (select count(*) from public.enquiry_hits where at > now() - interval '1 day') >= per_day then
    return 'total';
  end if;
  insert into public.enquiry_hits (visitor) values (p_visitor);
  return 'ok';
end $$;

create function public.enquiry_submit(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  c jsonb := public.cfg();
  nm text := public._clean(p->>'name', 80);
  p10 text := public._phone10(p->>'phone');
  who text := public._clean(p->>'who', 40);
  income text := public._clean(p->>'income', 40);
  q text := public._clean(p->>'question', 600);
  src text := coalesce(c->'enquiry'->'sources'->>public._clean(p->>'src', 8), c->'enquiry'->>'defaultSource', 'Enquiry page');
  wants text[]; prods text[]; v_owner uuid; v_existing bigint; v_lead bigint; v_note text;
begin
  if length(nm) < 2 then perform public._bad('Please enter your name.'); end if;
  if p10 !~ coalesce(c->'locale'->>'phonePattern', '^\d{10}$') then perform public._bad('Please enter a valid mobile number.'); end if;

  -- Only option keys from the settings are kept; their labels go into the note.
  select coalesce(array_agg(o->>'en'), '{}'), coalesce(array_agg(distinct pc) filter (where pc is not null), '{}')
    into wants, prods
    from jsonb_array_elements(c->'enquiry'->'helpOptions') o
    left join lateral jsonb_array_elements_text(o->'products') pc on true
   where o->>'key' in (select jsonb_array_elements_text(coalesce(p->'wants', '[]'::jsonb)));
  v_note := concat_ws(' ', '[' || src || ']',
    (select 'Is: ' || (o->>'en') || '.' from jsonb_array_elements(c->'enquiry'->'whoAreYou') o where o->>'key' = who),
    (select 'Income: ' || (o->>'en') || ' a month.' from jsonb_array_elements(c->'enquiry'->'incomeBands') o where o->>'key' = income),
    case when cardinality(wants) > 0 then 'Wants: ' || array_to_string(array(select distinct unnest(wants)), ', ') || '.' end,
    case when public._clean(p->>'wants_other', 160) <> '' then 'Also: ' || public._clean(p->>'wants_other', 160) || '.' end,
    case when q <> '' then 'Asked: ' || q end);

  -- Inbound owner: the first active person with the configured role, else the owner.
  select id into v_owner from public.profiles
   where is_active and role::text in (coalesce(c->'sales'->>'inboundOwnerRole', 'owner'), 'owner')
   order by (role::text = coalesce(c->'sales'->>'inboundOwnerRole', 'owner')) desc, created_at limit 1;

  select lc.lead_id into v_existing from public.lead_contacts lc where lc.phone10 = p10;
  if v_existing is not null then
    v_lead := v_existing;
    update public.leads set owner_id = coalesce(leads.owner_id, v_owner),
           products_interest = array(select distinct unnest(products_interest || prods)), updated_at = now()
     where id = v_lead;
  else
    insert into public.leads (name, stage, source, owner_id, products_interest, phone_last4, occupation)
    values (nm, 'new', src, v_owner, prods, right(p10, 4),
            coalesce((select o->>'en' from jsonb_array_elements(c->'enquiry'->'whoAreYou') o where o->>'key' = who), ''))
    returning id into v_lead;
    insert into public.lead_contacts (lead_id, phone, phone10) values (v_lead, p10, p10);
    insert into public.stage_history (lead_id, stage, note) values (v_lead, 'new', 'From the enquiry form · ' || src);
  end if;
  insert into public.lead_notes (lead_id, outcome, note) values (v_lead, 'enquiry', v_note);
  insert into public.lead_alerts (lead_id, user_id, source, repeat)
  values (v_lead, (select l.owner_id from public.leads l where l.id = v_lead), src, v_existing is not null);
  return jsonb_build_object('ok', true, 'first', split_part(nm, ' ', 1));
end $$;

-- What the public enquiry page needs: company and options. No lead data.
create function public.public_enquiry_config() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'company', jsonb_build_object('name', c->'company'->'name', 'arn', c->'company'->'arn',
                                  'disclaimer', c->'company'->'amfiDisclaimer'),
    'phone', jsonb_build_object('digits', c->'locale'->'phoneDigits', 'pattern', c->'locale'->'phonePattern',
                                'countryCode', c->'locale'->'countryCode'),
    'whoAreYou', c->'enquiry'->'whoAreYou', 'incomeBands', c->'enquiry'->'incomeBands',
    'helpOptions', (select jsonb_agg(o - 'products') from jsonb_array_elements(c->'enquiry'->'helpOptions') o))
  from (select public.cfg() c) x
$$;
