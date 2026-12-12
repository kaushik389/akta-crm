-- Akta Wealth CRM · 1 of 3 · tables and who-sees-what (row level security).
--
-- Rules that hold everywhere (from the Sales Kit fixes file):
--  * Fix 1: a caller sees only leads they own; owner and admin see all; ops sees only
--    leads at Proposal or Invested (for KYC and paperwork). Every child table follows
--    the lead's visibility. Writes go only through the functions in migration 2,
--    which check scope again and answer 403 (errcode 42501).
--  * Fix 8: phone numbers and emails live in lead_contacts, which the browser can
--    never read. Leads carry only the last 4 digits.
--  * Fix 6: every "today" / "this month" is worked out in the configured time zone.
--  * Additions only: nothing here drops or rewrites data.

-- ---------------------------------------------------------------- settings
create table public.app_settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

-- The business settings (config/business.json, loaded by supabase/seed/settings.sql).
create function public.cfg() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select value from public.app_settings where key = 'business'), '{}'::jsonb)
$$;

create function public.app_tz() returns text
language sql stable set search_path = public as $$
  select coalesce(public.cfg()->'locale'->>'timeZone', 'UTC')
$$;

-- Today, as a date, in the business's own time zone (never UTC).
create function public.local_today() returns date
language sql stable set search_path = public as $$
  select (now() at time zone public.app_tz())::date
$$;

-- The instant a local calendar day starts, e.g. midnight in Surat.
create function public.day_start(d date) returns timestamptz
language sql stable set search_path = public as $$
  select (d::timestamp at time zone public.app_tz())
$$;

create function public.local_month_start() returns date
language sql stable set search_path = public as $$
  select date_trunc('month', public.local_today())::date
$$;

create function public.product(p_code text) returns jsonb
language sql stable set search_path = public as $$
  select p from jsonb_array_elements(public.cfg()->'products') p where p->>'code' = p_code limit 1
$$;

-- ---------------------------------------------------------------- people
create type public.app_role as enum ('owner', 'admin', 'caller', 'ops');

-- One row per sign-in (Supabase Auth). The CRM does not keep its own user table.
create table public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  full_name  text not null,
  initials   text not null default '',
  role       public.app_role not null default 'caller',
  sells      boolean not null default true,   -- appears in Results (the owner too, if they sell)
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);

create function public.my_role() returns public.app_role
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() and is_active
$$;

create function public.is_manager() returns boolean
language sql stable set search_path = public as $$
  select coalesce(public.my_role() in ('owner', 'admin'), false)
$$;

create function public.can_approve() returns boolean
language sql stable set search_path = public as $$
  select coalesce(public.my_role()::text in (
    select jsonb_array_elements_text(public.cfg()->'sales'->'approverRoles')), false)
$$;

-- Fix 1 · the one scope helper. Used by every policy and every write function.
create function public.lead_in_scope(p_owner uuid, p_stage text) returns boolean
language sql stable set search_path = public as $$
  select case public.my_role()
    when 'owner'  then true
    when 'admin'  then true
    when 'caller' then p_owner = auth.uid()
    when 'ops'    then p_stage in ('proposal', 'invested')
    else false
  end
$$;

-- ---------------------------------------------------------------- leads
create table public.leads (
  id                     bigint generated always as identity primary key,
  name                   text not null check (length(trim(name)) > 0),
  city                   text not null default '',
  occupation             text not null default '',
  stage                  text not null default 'new'
                         check (stage in ('new','talking','meeting','proposal','invested','not_now','lost')),
  source                 text not null default '',
  referred_by            bigint references public.leads(id) on delete set null,
  owner_id               uuid references public.profiles(id) on delete set null,
  heat                   text check (heat in ('hot','warm','cold')),
  products_interest      text[] not null default '{}',
  next_step              text not null default '',
  next_step_at           date,
  next_step_by_person_at timestamptz,          -- fix 7: AI next step never overwrites a person's
  last_contact_at        timestamptz,
  last_contact_how       text not null default '',
  ai_read                text not null default '',
  summary                text not null default '',
  kyc_status             text not null default 'unknown' check (kyc_status in ('unknown','pending','verified')),
  risk_profile           text not null default '',
  phone_last4            text not null default '',
  batch                  text not null default '',
  profile                jsonb not null default '{}'::jsonb,  -- facts and AI call brief; never a phone or email
  stage_changed_at       timestamptz not null default now(),
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create index leads_owner_idx on public.leads (owner_id);
create index leads_stage_idx on public.leads (stage);
create index leads_next_idx  on public.leads (next_step_at);

-- Private: the browser never reads this table (no policies; select revoked below).
create table public.lead_contacts (
  lead_id bigint primary key references public.leads(id) on delete cascade,
  phone   text not null default '',
  phone10 text not null default '',             -- last 10 digits: duplicate check and call matching
  email   text not null default ''
);
create unique index lead_contacts_phone10_uq on public.lead_contacts (phone10) where phone10 <> '';
create index lead_contacts_email_idx on public.lead_contacts (lower(email)) where email <> '';

create table public.stage_history (
  id      bigint generated always as identity primary key,
  lead_id bigint not null references public.leads(id) on delete cascade,
  stage   text not null,
  note    text not null default '',
  by_user uuid references public.profiles(id) on delete set null,
  at      timestamptz not null default now()
);
create index stage_history_lead_idx on public.stage_history (lead_id, at);

-- ---------------------------------------------------------------- calls
create table public.calls (
  id             bigint generated always as identity primary key,
  lead_id        bigint references public.leads(id) on delete set null,
  user_id        uuid references public.profiles(id) on delete set null,
  at             timestamptz not null default now(),
  seconds        integer not null default 0 check (seconds >= 0),
  connected      boolean not null default true,
  direction      text not null default 'out' check (direction in ('out','in','missed')),
  source         text not null default 'crm' check (source in ('crm','phone','manual')),
  outcome        text not null default '',
  -- fix 7: the full list of call states; a call logged by hand is done
  status         text not null default 'done'
                 check (status in ('queued','needs_keys','transcribing','transcribed','analysing','done','error')),
  recording_path text not null default '',
  error          text not null default '',
  score          smallint check (score between 1 and 10),
  asked_next_step boolean,
  summary        text not null default '',
  tags           text[] not null default '{}',
  checks         jsonb not null default '[]'::jsonb,   -- the 5 sales steps with timestamps
  compliance     jsonb not null default '[]'::jsonb,   -- guaranteed returns, market-risk line, suitability...
  ai_heat        text check (ai_heat in ('hot','warm','cold')),
  ai_next_step   text not null default '',
  ai_next_days   smallint,
  transcript     jsonb not null default '[]'::jsonb,
  created_at     timestamptz not null default now()
);
create index calls_lead_idx on public.calls (lead_id, at desc);
create index calls_user_idx on public.calls (user_id, at desc);

-- What a person says after a call. Fix 4: linked to its call by call_id, not by a time window.
create table public.lead_notes (
  id           bigint generated always as identity primary key,
  lead_id      bigint not null references public.leads(id) on delete cascade,
  call_id      bigint references public.calls(id) on delete set null,
  by_user      uuid references public.profiles(id) on delete set null,
  outcome      text not null default '',
  note         text not null default '',
  tags         text[] not null default '{}',
  next_step    text not null default '',
  next_step_at date,
  created_at   timestamptz not null default now()
);
create index lead_notes_lead_idx on public.lead_notes (lead_id, created_at desc);

-- ---------------------------------------------------------------- investments
-- One investment per proposal (the kit's "deal"): a SIP, a lumpsum, a premium, a PMS cheque...
create table public.investments (
  id           bigint generated always as identity primary key,
  lead_id      bigint not null references public.leads(id) on delete cascade,
  product_code text not null,
  product_name text not null,                 -- snapshot at creation
  kind         text not null check (kind in ('sip','lumpsum','premium')),
  amount       numeric(14,2) not null check (amount > 0),   -- proposed: per month for SIP, per year for premium
  list_amount  numeric(14,2) not null default 0,            -- product's list amount at creation (0 = none)
  status       text not null default 'open' check (status in ('open','won','lost')),
  created_by   uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index investments_lead_idx on public.investments (lead_id);

-- Fix 5 · the ledger. Totals come only from approved rows, grouped by done_on.
create table public.investment_entries (
  id            bigint generated always as identity primary key,
  investment_id bigint not null references public.investments(id) on delete cascade,
  amount        numeric(14,2) not null check (amount > 0),
  done_on       date not null,
  method        text not null default '',
  note          text not null default '',
  recorded_by   uuid references public.profiles(id) on delete set null,
  status        text not null default 'pending' check (status in ('pending','approved','rejected')),
  decided_by    uuid references public.profiles(id) on delete set null,
  decided_at    timestamptz,
  reason        text not null default '',
  created_at    timestamptz not null default now()
);
create index investment_entries_inv_idx on public.investment_entries (investment_id);
create index investment_entries_status_idx on public.investment_entries (status, done_on);

-- ---------------------------------------------------------------- the rest
create table public.attendance (
  id           bigint generated always as identity primary key,
  user_id      uuid not null references public.profiles(id) on delete cascade,
  day          date not null,
  check_in_at  timestamptz not null default now(),
  check_out_at timestamptz,
  place        text not null default '',
  unique (user_id, day)
);

create table public.import_batches (
  id      bigint generated always as identity primary key,
  file    text not null default '',
  source  text not null default '',
  batch   text not null default '',
  added   integer not null default 0,
  merged  integer not null default 0,
  skipped integer not null default 0,
  by_user uuid references public.profiles(id) on delete set null,
  at      timestamptz not null default now()
);

create table public.lead_alerts (
  id      bigint generated always as identity primary key,
  lead_id bigint not null references public.leads(id) on delete cascade,
  user_id uuid references public.profiles(id) on delete set null,
  source  text not null default '',
  repeat  boolean not null default false,
  at      timestamptz not null default now()
);

create table public.audit_log (
  id        bigint generated always as identity primary key,
  at        timestamptz not null default now(),
  by_user   uuid,
  action    text not null,
  entity    text not null,
  entity_id text not null default '',
  detail    jsonb not null default '{}'::jsonb
);

-- Server only: one-time tokens behind the Call and WhatsApp buttons (fix 8).
create table public.dial_tokens (
  token      uuid primary key default gen_random_uuid(),
  lead_id    bigint not null references public.leads(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  kind       text not null check (kind in ('tel','wa')),
  created_at timestamptz not null default now(),
  used_at    timestamptz
);

-- Server only: enquiry form rate limits (fix 9). Kept in the database so limits
-- survive restarts of the edge function.
create table public.enquiry_hits (
  id      bigint generated always as identity primary key,
  visitor text not null,
  at      timestamptz not null default now()
);
create index enquiry_hits_visitor_idx on public.enquiry_hits (visitor, at);
create index enquiry_hits_at_idx on public.enquiry_hits (at);

-- ---------------------------------------------------------------- row level security
alter table public.app_settings       enable row level security;
alter table public.profiles           enable row level security;
alter table public.leads              enable row level security;
alter table public.lead_contacts      enable row level security;
alter table public.stage_history      enable row level security;
alter table public.calls              enable row level security;
alter table public.lead_notes         enable row level security;
alter table public.investments        enable row level security;
alter table public.investment_entries enable row level security;
alter table public.attendance         enable row level security;
alter table public.import_batches     enable row level security;
alter table public.lead_alerts        enable row level security;
alter table public.audit_log          enable row level security;
alter table public.dial_tokens        enable row level security;
alter table public.enquiry_hits       enable row level security;

create policy "team can see names" on public.profiles for select to authenticated
  using (public.my_role() is not null);

create policy "leads in scope" on public.leads for select to authenticated
  using (public.lead_in_scope(owner_id, stage));

-- Children follow the lead: the subquery runs under the same lead policy.
create policy "history of visible leads" on public.stage_history for select to authenticated
  using (exists (select 1 from public.leads l where l.id = lead_id));

create policy "notes of visible leads" on public.lead_notes for select to authenticated
  using (exists (select 1 from public.leads l where l.id = lead_id));

-- Ops handles paperwork, not sales numbers: no calls, no money.
create policy "calls of visible leads" on public.calls for select to authenticated
  using (public.my_role() <> 'ops' and (
         exists (select 1 from public.leads l where l.id = lead_id)
         or (lead_id is null and (user_id = auth.uid() or public.is_manager()))));

create policy "investments of visible leads" on public.investments for select to authenticated
  using (public.my_role() <> 'ops' and exists (select 1 from public.leads l where l.id = lead_id));

create policy "entries of visible investments" on public.investment_entries for select to authenticated
  using (exists (select 1 from public.investments i where i.id = investment_id));

create policy "own or team attendance" on public.attendance for select to authenticated
  using (user_id = auth.uid() or public.is_manager());

create policy "managers see imports" on public.import_batches for select to authenticated
  using (public.is_manager());

create policy "own alerts" on public.lead_alerts for select to authenticated
  using (user_id = auth.uid());

create policy "managers see audit" on public.audit_log for select to authenticated
  using (public.is_manager());

-- app_settings, lead_contacts, dial_tokens, enquiry_hits: no policies at all.
