-- Migration 8 · Back office processes what sales entered.
--
--  * Sales (callers, associate partners) record the money; only they or a manager can.
--    The back office can never create an entry: it only processes one that exists.
--  * The back office (ops) now sees investments and amounts of the leads it handles
--    (Proposal and Invested), so it can process them.
--  * Each entry gets a back-office state: to do -> done (with a reference number) or problem (with a reason).
--    Owner approval stays separate and unchanged.
--  * money_summary takes an optional branch, so the sales head can see each branch's numbers.
-- Additions only: nothing here drops or rewrites data.

alter table public.investment_entries
  add column process_status text not null default 'to_do' check (process_status in ('to_do', 'done', 'problem')),
  add column process_ref    text not null default '',
  add column process_note   text not null default '',
  add column processed_by   uuid references public.profiles(id) on delete set null,
  add column processed_at   timestamptz;
create index investment_entries_process_idx on public.investment_entries (process_status) where status <> 'rejected';

-- The back office sees investments (and so entries) of the leads it can see.
alter policy "investments of visible leads" on public.investments
  using (exists (select 1 from public.leads l where l.id = lead_id));

-- Entries list: back-office state, who processed it, and the lead owner's branch.
create or replace view public.entries_list with (security_invoker = true) as
select e.id, e.investment_id, i.lead_id, l.name as lead_name, i.product_code, i.product_name, i.kind,
       e.amount, e.done_on, e.method, e.note, e.status, e.reason, e.created_at,
       e.recorded_by, rb.full_name as recorded_by_name, e.decided_by, e.decided_at, i.provider,
       e.process_status, e.process_ref, e.process_note, e.processed_by, pb.full_name as processed_by_name, e.processed_at,
       coalesce(ow.branch, '') as owner_branch
  from public.investment_entries e
  join public.investments i on i.id = e.investment_id
  join public.leads l on l.id = i.lead_id
  left join public.profiles rb on rb.id = e.recorded_by
  left join public.profiles pb on pb.id = e.processed_by
  left join public.profiles ow on ow.id = l.owner_id;

-- Investments list: the lead owner's branch, for the branch filter.
create or replace view public.investments_list with (security_invoker = true) as
select i.id, i.lead_id, l.name as lead_name, l.owner_id, i.product_code, i.product_name, i.kind,
       i.amount, i.list_amount, (i.list_amount > 0 and i.amount <> i.list_amount) as custom_amount,
       i.status, i.created_at,
       coalesce(sum(e.amount) filter (where e.status = 'approved'), 0) as approved_total,
       coalesce(sum(e.amount) filter (where e.status = 'pending'), 0)  as pending_total,
       count(e.id) filter (where e.status = 'pending')                as pending_count,
       max(e.done_on) filter (where e.status = 'approved')            as last_done_on,
       i.provider,
       coalesce(ow.branch, '') as owner_branch
  from public.investments i
  join public.leads l on l.id = i.lead_id
  left join public.profiles ow on ow.id = l.owner_id
  left join public.investment_entries e on e.investment_id = i.id
 group by i.id, l.name, l.owner_id, ow.branch;

-- Back office (or a manager) marks an entry done or a problem. Sales cannot process their own entries.
create function public.process_entry(p_entry bigint, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  e public.investment_entries; l public.leads;
  st  text := coalesce(p->>'status', '');
  ref text := public._clean(p->>'ref', 60);
  nt  text := public._clean(p->>'note', 300);
begin
  perform public._uid();
  if not (public.my_role() = 'ops' or public.is_manager()) then
    raise exception 'Only the back office can process transactions.' using errcode = '42501';
  end if;
  select * into e from public.investment_entries where id = p_entry for update;
  if not found then raise exception 'Entry not found.' using errcode = 'P0002'; end if;
  select x.* into l from public.leads x join public.investments i on i.lead_id = x.id where i.id = e.investment_id;
  if not public.lead_in_scope(l.owner_id, l.stage) then
    raise exception 'This lead is not in your list.' using errcode = '42501';
  end if;
  if e.status = 'rejected' then perform public._bad('The owner rejected this entry. Nothing to process.'); end if;
  if st not in ('to_do', 'done', 'problem') then perform public._bad('Pick done or problem.'); end if;
  if st = 'done' and ref = '' then perform public._bad('Add the reference number (folio, application or policy no.).'); end if;
  if st = 'problem' and nt = '' then perform public._bad('Say what the problem is, so sales can fix it.'); end if;

  update public.investment_entries
     set process_status = st,
         process_ref  = case when st = 'done' then ref else process_ref end,
         process_note = nt,
         processed_by = case when st = 'to_do' then null else auth.uid() end,
         processed_at = case when st = 'to_do' then null else now() end
   where id = p_entry;
  perform public._audit('process_entry', 'investment_entry', p_entry::text,
                        jsonb_build_object('status', st, 'ref', ref, 'note', nt));
  return jsonb_build_object('ok', true, 'process_status', st);
end $$;

-- Money summary, optionally for one branch (the lead owner's branch).
drop function public.money_summary(date);
create function public.money_summary(p_month date default null, p_branch text default null) returns jsonb
language sql stable security invoker set search_path = public as $$
  with m as (select date_trunc('month', coalesce(p_month, public.local_today()))::date as start),
  e as (select x.* from public.entries_list x, m
         where x.status = 'approved' and x.done_on >= m.start and x.done_on < (m.start + interval '1 month')::date
           and (coalesce(p_branch, '') = '' or x.owner_branch = p_branch))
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

grant execute on function public.process_entry(bigint, jsonb), public.money_summary(date, text) to authenticated;
