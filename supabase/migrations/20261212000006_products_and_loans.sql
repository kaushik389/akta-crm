-- Akta Wealth CRM · 6 · the real product list.
--
-- Adds Loans (a fourth kind of money, counted on its own: not investment, not premium),
-- and the company for each proposal (Bajaj Life, Care Health, HDFC ERGO, an AMC, a bank...).
-- Only adds: no rows change, no data is removed.

alter table public.investments add column if not exists provider text not null default '';
alter table public.investments drop constraint if exists investments_kind_check;
alter table public.investments add constraint investments_kind_check
  check (kind in ('sip', 'lumpsum', 'premium', 'loan'));

create or replace function public._apply_stage(l public.leads, p_stage text, p jsonb) returns jsonb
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

  -- Which company: Bajaj Life, Care Health, an AMC, a bank for a loan...
  if inv.id is not null and public._clean(p->>'provider', 60) <> '' then
    update public.investments set provider = public._clean(p->>'provider', 60) where id = inv.id;
  end if;

  if p_stage <> l.stage then
    perform public._set_stage(l.id, p_stage, note);
  end if;
  return jsonb_build_object('stage', p_stage, 'investment_id', inv.id, 'entry_id', e.id, 'entry_status', e.status);
end $$;

create or replace view public.investments_list with (security_invoker = true) as
select i.id, i.lead_id, l.name as lead_name, l.owner_id, i.product_code, i.product_name, i.kind,
       i.amount, i.list_amount, (i.list_amount > 0 and i.amount <> i.list_amount) as custom_amount,
       i.status, i.created_at,
       coalesce(sum(e.amount) filter (where e.status = 'approved'), 0) as approved_total,
       coalesce(sum(e.amount) filter (where e.status = 'pending'), 0)  as pending_total,
       count(e.id) filter (where e.status = 'pending')                as pending_count,
       max(e.done_on) filter (where e.status = 'approved')            as last_done_on,
       i.provider
  from public.investments i
  join public.leads l on l.id = i.lead_id
  left join public.investment_entries e on e.investment_id = i.id
 group by i.id, l.name, l.owner_id;

create or replace view public.entries_list with (security_invoker = true) as
select e.id, e.investment_id, i.lead_id, l.name as lead_name, i.product_code, i.product_name, i.kind,
       e.amount, e.done_on, e.method, e.note, e.status, e.reason, e.created_at,
       e.recorded_by, rb.full_name as recorded_by_name, e.decided_by, e.decided_at, i.provider
  from public.investment_entries e
  join public.investments i on i.id = e.investment_id
  join public.leads l on l.id = i.lead_id
  left join public.profiles rb on rb.id = e.recorded_by;

-- Loans have their own total. They do not count as money invested.
create or replace function public.money_summary(p_month date default null) returns jsonb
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
    'loans',         coalesce((select sum(amount) from e where kind = 'loan'), 0),
    'by_product',    coalesce((select jsonb_object_agg(product_code, t) from
                                (select product_code, sum(amount) t from e group by product_code) s), '{}'::jsonb),
    'needs_approval', (select count(*) from public.investment_entries where status = 'pending'))
$$;

create or replace function public.today_stats(p_team boolean default false) returns jsonb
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
    'invested_today', coalesce((select sum(amount) from e where kind in ('lumpsum', 'premium')), 0))
$$;
