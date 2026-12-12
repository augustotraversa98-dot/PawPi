-- Verification for migration 0195 (admin console monitor readers: totals, daily, list users, list businesses).
-- Read-only. Run in the Supabase SQL editor AFTER applying 0195 (the approval-gated workflow runs it for you).
-- EVERY row should read PASS (5 rows). Safe to run before 0195 too: the rows then read FAIL, never error.
with
want(proname, args) as (
  values ('app_admin_totals', ''),
         ('app_admin_daily', 'p_days integer'),
         ('app_admin_list_users', 'p_view text, p_limit integer, p_offset integer'),
         ('app_admin_list_businesses', 'p_view text, p_limit integer, p_offset integer')
),
fn as (
  select p.oid, p.proname, p.prosecdef, p.proconfig
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in (select proname from want)
),
checks as (
  select 1 as ord, 'all 4 readers exist' as check_name,
         coalesce((select string_agg(proname, ',' order by proname) from fn), '(none)') as detail,
         case when (select count(distinct proname) from fn) = 4 then 'PASS' else 'FAIL' end as status

  union all
  select 2, 'all 4 are SECURITY DEFINER',
         (select count(*) from fn where prosecdef)::text || ' / 4',
         case when (select count(*) from fn where prosecdef) = 4 then 'PASS' else 'FAIL' end

  union all
  select 3, 'all 4 pin search_path to public, pg_temp',
         (select count(*) from fn where 'search_path=public, pg_temp' = any (proconfig))::text || ' / 4',
         case when (select count(*) from fn where 'search_path=public, pg_temp' = any (proconfig)) = 4 then 'PASS' else 'FAIL' end

  union all
  select 4, 'pawpi_app may execute all 4',
         (select count(*) from fn where has_function_privilege('pawpi_app', oid, 'execute'))::text || ' / 4',
         case when (select count(*) from fn where has_function_privilege('pawpi_app', oid, 'execute')) = 4 then 'PASS' else 'FAIL' end

  union all
  select 5, 'PUBLIC, anon and authenticated may NOT execute any of them',
         coalesce((select string_agg(fn.proname || ':' || coalesce(nullif(a.grantee, 0)::regrole::text, 'PUBLIC'), ',')
                   from fn, aclexplode(coalesce((select proacl from pg_proc where oid = fn.oid), acldefault('f', 0::oid))) a
                   where a.privilege_type = 'EXECUTE'
                     and (a.grantee = 0 or a.grantee in (select oid from pg_roles where rolname in ('anon', 'authenticated')))),
                  'none'),
         case when (select count(*) from fn) = 4
               and not exists (select 1 from fn, aclexplode(coalesce((select proacl from pg_proc where oid = fn.oid), acldefault('f', 0::oid))) a
                               where a.privilege_type = 'EXECUTE'
                                 and (a.grantee = 0 or a.grantee in (select oid from pg_roles where rolname in ('anon', 'authenticated'))))
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
