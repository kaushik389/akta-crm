-- Akta Wealth CRM · 4 · hardening from the Supabase security advisor.

-- Pin the search path on the four small pure helpers (advisor: function_search_path_mutable).
alter function public._bad(text)                 set search_path = public;
alter function public._phone10(text)             set search_path = public;
alter function public._clean(text, int)          set search_path = public;
alter function public._sheet_stage(text)         set search_path = public;

-- Functions added by later migrations start closed: nobody but the service role can call
-- them until a migration grants it on purpose. (Supabase opens new functions by default.)
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges revoke execute on functions from public;   -- Postgres's own global default
alter default privileges in schema public grant execute on functions to service_role;

-- Tables and views added later also start closed to the browser.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
