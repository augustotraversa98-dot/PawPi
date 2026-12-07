-- Verification for migration 0172 (app_check_password_reset_token — reset-link check on page load).
-- Run in the Supabase SQL editor AFTER applying 0172. EVERY row should read PASS.
with fn as (
  select p.oid, p.prosecdef, p.proconfig
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'app_check_password_reset_token'
), checks as (
  select 1 as ord, 'function present: app_check_password_reset_token(text)' as check_name,
         count(*)::text as detail,
         case when count(*) = 1 then 'PASS' else 'FAIL' end as status
  from fn
  union all
  select 2, 'SECURITY DEFINER with search_path pinned',
         coalesce(string_agg(prosecdef::text || ' ' || coalesce(array_to_string(proconfig, ','), '(none)'), ';'), '(missing)'),
         case when bool_and(prosecdef and array_to_string(proconfig, ',') like '%search_path=public, pg_temp%') then 'PASS' else 'FAIL' end
  from fn
  union all
  select 3, 'pawpi_app can EXECUTE',
         coalesce(bool_and(has_function_privilege('pawpi_app', oid, 'EXECUTE'))::text, '(missing)'),
         case when bool_and(has_function_privilege('pawpi_app', oid, 'EXECUTE')) then 'PASS' else 'FAIL' end
  from fn
  union all
  select 4, 'PUBLIC / anon / authenticated cannot EXECUTE',
         coalesce(string_agg(g.grantee, ','), '(none)'),
         case when count(g.grantee) = 0 then 'PASS' else 'FAIL' end
  from information_schema.routine_privileges g
  where g.routine_schema = 'public' and g.routine_name = 'app_check_password_reset_token'
    and g.grantee in ('PUBLIC', 'anon', 'authenticated')
  union all
  select 5, 'unknown token reads false',
         app_check_password_reset_token(repeat('0', 64))::text,
         case when app_check_password_reset_token(repeat('0', 64)) = false then 'PASS' else 'FAIL' end
  union all
  select 6, 'null token reads false',
         app_check_password_reset_token(null)::text,
         case when app_check_password_reset_token(null) = false then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
