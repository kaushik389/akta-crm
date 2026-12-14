-- Migration 9 · Results and the end-of-day report.
--
-- One function, team_results(from, to, branch), answers both screens: per person, for the period,
-- calls, pick-ups, meetings, proposals, money (approved and waiting), attendance, and the state
-- of their list now (open, overdue, stuck, due next working day).
--  * A manager sees everyone who sells (owner, admin, callers, associate partners); a caller sees
--    only their own row; the back office has no sales results.
--  * Read-only. Additions only: nothing here drops or rewrites data.

-- Working days (settings: locale.workingDays, ISO 1 = Monday) from p_from to p_to, both included.
create function public._working_days(p_from date, p_to date) returns int
language sql stable set search_path = public as $$
  select count(*)::int from generate_series(p_from, p_to, interval '1 day') g
   where extract(isodow from g)::int = any (coalesce(
           array(select jsonb_array_elements_text(public.cfg()->'locale'->'workingDays')::int), '{1,2,3,4,5,6}'))
$$;

create function public.team_results(p_from date, p_to date, p_branch text default null)
returns table (
  user_id uuid, full_name text, initials text, role public.app_role, title text, branch text,
  calls int, connected int, talk_seconds int, meetings_fixed int, proposals int, invested_moves int,
  money_entries int, sip_per_month numeric, lumpsum numeric, premium numeric, loans numeric, pending_amount numeric,
  days_present int, check_in_at timestamptz, check_out_at timestamptz, place text,
  open_leads int, overdue int, stuck int, due_next int, next_day date, working_days int, call_target int)
language plpgsql stable security definer set search_path = public as $$
declare
  me    uuid := public._uid();
  mgr   boolean := public.is_manager();
  today date := public.local_today();
  t0    timestamptz;
  t1    timestamptz;
  wd    int;
  tgt   int := coalesce((public.cfg()->'sales'->>'dailyCallTarget')::int, 40);
  n     int := coalesce((public.cfg()->'sales'->>'stuckAfterWorkingDays')::int, 2);
  nxt   date;
begin
  if public.my_role() = 'ops' then raise exception 'Results are for the sales team.' using errcode = '42501'; end if;
  if p_from is null or p_to is null or p_from > p_to then perform public._bad('Pick a valid period.'); end if;
  if p_to - p_from > 366 then perform public._bad('Pick a period of one year or less.'); end if;
  t0 := public.day_start(p_from);
  t1 := public.day_start(p_to + 1);
  wd := public._working_days(p_from, least(p_to, today));
  select min(g)::date into nxt from generate_series(today + 1, today + 7, interval '1 day') g
   where public._working_days(g::date, g::date) = 1;

  return query
  with people as (
    select p.* from public.profiles p
     where p.is_active and p.sells and p.role <> 'ops'
       and (mgr or p.id = me)
       and (coalesce(p_branch, '') = '' or p.branch = p_branch))
  select p.id, p.full_name, p.initials, p.role, p.title, p.branch,
         c.calls, c.connected, c.secs,
         (select count(*)::int from public.lead_notes x
           where x.by_user = p.id and x.outcome = 'meeting_fixed' and x.created_at >= t0 and x.created_at < t1),
         (select count(*)::int from public.stage_history h
           where h.by_user = p.id and h.stage = 'proposal' and h.at >= t0 and h.at < t1),
         (select count(*)::int from public.stage_history h
           where h.by_user = p.id and h.stage = 'invested' and h.at >= t0 and h.at < t1),
         e.cnt, e.sip, e.lump, e.prem, e.loan, e.pend,
         a.days, a.cin, a.cout, coalesce(a.place, ''),
         l.open, l.overdue, l.stuck, l.due_next, nxt,
         wd, tgt * wd
    from people p
    cross join lateral (
      select count(*)::int as calls, count(*) filter (where x.connected)::int as connected, coalesce(sum(x.seconds), 0)::int as secs
        from public.calls x where x.user_id = p.id and x.at >= t0 and x.at < t1) c
    cross join lateral (
      select count(*)::int as cnt,
             coalesce(sum(x.amount) filter (where x.status = 'approved' and i.kind = 'sip'), 0)     as sip,
             coalesce(sum(x.amount) filter (where x.status = 'approved' and i.kind = 'lumpsum'), 0) as lump,
             coalesce(sum(x.amount) filter (where x.status = 'approved' and i.kind = 'premium'), 0) as prem,
             coalesce(sum(x.amount) filter (where x.status = 'approved' and i.kind = 'loan'), 0)    as loan,
             coalesce(sum(x.amount) filter (where x.status = 'pending'), 0)                          as pend
        from public.investment_entries x join public.investments i on i.id = x.investment_id
       where x.recorded_by = p.id and x.status <> 'rejected' and x.done_on between p_from and p_to) e
    cross join lateral (
      select count(*)::int as days, min(x.check_in_at) as cin, max(x.check_out_at) as cout,
             (array_agg(x.place order by x.day desc))[1] as place
        from public.attendance x where x.user_id = p.id and x.day between p_from and p_to) a
    cross join lateral (
      select count(*) filter (where x.stage in ('new','talking','meeting','proposal'))::int as open,
             count(*) filter (where x.stage in ('new','talking','meeting','proposal','not_now') and x.next_step_at < today)::int as overdue,
             count(*) filter (where x.stage in ('new','talking','meeting','proposal')
                                and public._working_days((x.stage_changed_at at time zone public.app_tz())::date + 1, today) >= n)::int as stuck,
             count(*) filter (where x.stage not in ('invested','lost') and x.next_step_at = nxt)::int as due_next
        from public.leads x where x.owner_id = p.id) l
   order by p.branch, p.full_name;
end $$;

grant execute on function public.team_results(date, date, text) to authenticated;
