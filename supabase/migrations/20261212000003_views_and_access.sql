-- Akta Wealth CRM · 3 of 3 · what the screens read, and who may call what.
-- Every view and read function here runs as the signed-in person (security_invoker),
-- so the row level security from migration 1 decides what each person sees.

-- ---------------------------------------------------------------- Leads (table and board)
-- Fix 10 · priority sort: overdue first, then stage (Proposal, Meeting, Talking, New),
-- then heat (Hot, Warm, Cold), then the oldest. Order by prio_overdue, prio_stage, prio_heat, created_at.
create view public.leads_list with (security_invoker = true) as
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
       case l.heat when 'hot' then 0 when 'warm' then 1 when 'cold' then 2 else 3 end as prio_heat
  from public.leads l
  left join public.profiles p on p.id = l.owner_id
  left join lateral (select i.id, i.product_code, i.amount from public.investments i
                      where i.lead_id = l.id and i.status = 'open' order by i.id desc limit 1) inv on true;

-- ---------------------------------------------------------------- Investments (the kit's Deals + Payments)
-- Fix 5 · money counts only when approved. Custom amount shows beside the list amount.
create view public.investments_list with (security_invoker = true) as
select i.id, i.lead_id, l.name as lead_name, l.owner_id, i.product_code, i.product_name, i.kind,
       i.amount, i.list_amount, (i.list_amount > 0 and i.amount <> i.list_amount) as custom_amount,
       i.status, i.created_at,
       coalesce(sum(e.amount) filter (where e.status = 'approved'), 0) as approved_total,
       coalesce(sum(e.amount) filter (where e.status = 'pending'), 0)  as pending_total,
       count(e.id) filter (where e.status = 'pending')                as pending_count,
       max(e.done_on) filter (where e.status = 'approved')            as last_done_on
  from public.investments i
  join public.leads l on l.id = i.lead_id
  left join public.investment_entries e on e.investment_id = i.id
 group by i.id, l.name, l.owner_id;

-- Entries with their lead, for the Investments screen and the "Needs approval" tab.
create view public.entries_list with (security_invoker = true) as
select e.id, e.investment_id, i.lead_id, l.name as lead_name, i.product_code, i.product_name, i.kind,
       e.amount, e.done_on, e.method, e.note, e.status, e.reason, e.created_at,
       e.recorded_by, rb.full_name as recorded_by_name, e.decided_by, e.decided_at
  from public.investment_entries e
  join public.investments i on i.id = e.investment_id
  join public.leads l on l.id = i.lead_id
  left join public.profiles rb on rb.id = e.recorded_by;

-- Totals for a month (default: this month in the business time zone). Approved only, by done_on.
create function public.money_summary(p_month date default null) returns jsonb
language sql stable security invoker set search_path = public as $$
  with m as (select date_trunc('month', coalesce(p_month, public.local_today()))::date as start),
  e as (select x.* from public.entries_list x, m
         where x.status = 'approved' and x.done_on >= m.start and x.done_on < (m.start + interval '1 month')::date)
  select jsonb_build_object(
    'month', (select start from m),
    'sip_per_month', coalesce((select sum(amount) from e where kind = 'sip'), 0),
    'sip_count',     (select count(*) from e where kind = 'sip'),
    'lumpsum',       coalesce((select sum(amount) from e where kind = 'lumpsum'), 0),
    'premium',       coalesce((select sum(amount) from e where kind = 'premium'), 0),
    'by_product',    coalesce((select jsonb_object_agg(product_code, t) from
                                (select product_code, sum(amount) t from e group by product_code) s), '{}'::jsonb),
    'needs_approval', (select count(*) from public.investment_entries where status = 'pending'))
$$;

-- ---------------------------------------------------------------- Today
-- The calling list, in this order:
--   0 overdue · 1 due today · 2 proposal waiting · 3 new, never contacted · 4 talking/meeting with no date
-- Not now stays hidden until its date. Invested and Lost never show. Ties: oldest lead first.
create function public.today_queue(p_team boolean default false)
returns table (lead_id bigint, name text, city text, stage text, heat text, products text[],
               next_step text, next_step_at date, rank int, tag text, days_overdue int)
language sql stable security invoker set search_path = public as $$
  with t as (select public.local_today() as d),
  q as (
    select l.*, t.d,
      case
        when l.next_step_at is not null and l.next_step_at < t.d then 0
        when l.next_step_at = t.d then 1
        when l.stage = 'proposal' then 2
        when l.stage = 'new' and l.last_contact_at is null then 3
        when l.stage in ('talking','meeting') and l.next_step_at is null then 4
      end as rnk
    from public.leads l, t
    where l.stage not in ('invested','lost')
      and not (l.stage = 'not_now' and (l.next_step_at is null or l.next_step_at > t.d))
      and (l.owner_id = auth.uid() or (p_team and public.is_manager()))
  )
  select id, name, city, stage, heat, products_interest, next_step, next_step_at, rnk,
         case rnk when 0 then 'overdue' when 1 then 'due_today' when 2 then 'proposal' when 3 then 'new' else 'no_date' end,
         case when rnk = 0 then (d - next_step_at) end
    from q where rnk is not null
   order by rnk, created_at, id
$$;

-- The four numbers on Today, for the signed-in person (or the team, for managers).
create function public.today_stats(p_team boolean default false) returns jsonb
language sql stable security invoker set search_path = public as $$
  with t as (select public.day_start(public.local_today()) as s, public.local_today() as d),
  c as (select x.* from public.calls x, t
         where x.at >= t.s and (x.user_id = auth.uid() or (p_team and public.is_manager()))),
  e as (select x.* from public.entries_list x, t
         where x.status = 'approved' and x.done_on = t.d and (x.recorded_by = auth.uid() or (p_team and public.is_manager())))
  select jsonb_build_object(
    'calls', (select count(*) from c),
    'target', coalesce((public.cfg()->'sales'->>'dailyCallTarget')::int, 40),
    'connected', (select count(*) from c where connected),
    'meetings_fixed', (select count(*) from public.lead_notes n, t
                        where n.outcome = 'meeting_fixed' and n.created_at >= t.s
                          and (n.by_user = auth.uid() or (p_team and public.is_manager()))),
    'new_sip_per_month', coalesce((select sum(amount) from e where kind = 'sip'), 0),
    'new_sip_count', (select count(*) from e where kind = 'sip'),
    'invested_today', coalesce((select sum(amount) from e where kind <> 'sip'), 0))
$$;

-- From IPC · stuck leads: open leads whose stage has not moved for N working days.
create function public.stuck_leads(p_team boolean default false)
returns table (lead_id bigint, name text, stage text, working_days int)
language sql stable security invoker set search_path = public as $$
  with s as (
    select coalesce((public.cfg()->'sales'->>'stuckAfterWorkingDays')::int, 2) as n,
           coalesce(array(select jsonb_array_elements_text(public.cfg()->'locale'->'workingDays')::int), '{1,2,3,4,5,6}') as wd,
           public.local_today() as d),
  w as (
    select l.id, l.name, l.stage, l.created_at,
           (select count(*)::int from generate_series((l.stage_changed_at at time zone public.app_tz())::date + 1, s.d, interval '1 day') g
             where extract(isodow from g)::int = any(s.wd)) as wdays, s.n
      from public.leads l, s
     where l.stage in ('new','talking','meeting','proposal')
       and (l.owner_id = auth.uid() or (p_team and public.is_manager())))
  select id, name, stage, wdays from w where wdays >= n order by wdays desc, created_at
$$;

-- ---------------------------------------------------------------- who may call what
-- Browsers (anon, authenticated) never write tables directly; they read what RLS allows.
revoke all on all tables in schema public from anon, authenticated;
grant select on public.profiles, public.leads, public.stage_history, public.calls, public.lead_notes,
                public.investments, public.investment_entries, public.attendance, public.import_batches,
                public.lead_alerts, public.audit_log,
                public.leads_list, public.investments_list, public.entries_list
  to authenticated;
-- lead_contacts, dial_tokens, enquiry_hits, app_settings: no browser access at all.

revoke execute on all functions in schema public from public, anon, authenticated;

-- Helpers the policies and views call while running as the signed-in person.
grant execute on function public.cfg(), public.app_tz(), public.local_today(), public.day_start(date),
  public.local_month_start(), public.product(text), public.my_role(), public.is_manager(),
  public.can_approve(), public.lead_in_scope(uuid, text)
  to authenticated;

-- The actions and lists the app calls.
grant execute on function
  public.move_stage(bigint, text, jsonb), public.after_call(bigint, jsonb),
  public.record_entry(bigint, jsonb), public.decide_entry(bigint, boolean, text),
  public.add_lead(jsonb), public.reassign_lead(bigint, uuid), public.set_kyc(bigint, text, text),
  public.import_preview(jsonb), public.import_commit(jsonb, text, text, text, uuid),
  public.check_in(text), public.check_out(), public.dial_token(bigint, text),
  public.today_queue(boolean), public.today_stats(boolean), public.stuck_leads(boolean),
  public.money_summary(date)
  to authenticated;

-- The public enquiry page may read its options, nothing else.
grant execute on function public.public_enquiry_config() to anon, authenticated;

-- Edge functions only (they run with the service role key on the server).
grant execute on function public.enquiry_allow(text), public.enquiry_submit(jsonb),
  public.consume_dial_token(uuid), public.public_enquiry_config()
  to service_role;
