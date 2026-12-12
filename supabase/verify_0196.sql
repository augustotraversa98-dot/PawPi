-- Verification for migration 0196 (anonymous product analytics counters: product_daily + writer + 2 admin readers).
-- Read-only. Run in the Supabase SQL editor AFTER applying 0196 (the approval-gated workflow runs it for you).
-- EVERY row should read PASS (8 rows). Safe to run before 0196 too: the rows then read FAIL, never error. No row names
-- the 0196 table directly in a FROM clause.
with
fn as (
  select p.oid, p.proname, p.prosecdef, p.proconfig
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('app_record_product', 'app_admin_product', 'app_admin_product_daily')
),
checks as (
  select 1 as ord, 'product_daily exists' as check_name,
         count(*)::text || ' / 1' as detail,
         case when count(*) = 1 then 'PASS' else 'FAIL' end as status
  from pg_tables where schemaname = 'public' and tablename = 'product_daily'

  union all
  select 2, 'product_daily ENABLE + FORCE row level security',
         count(*)::text || ' / 1',
         case when count(*) = 1 then 'PASS' else 'FAIL' end
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'product_daily' and c.relrowsecurity and c.relforcerowsecurity

  union all
  select 3, 'product_daily: only an admin SELECT policy',
         coalesce(string_agg(policyname || ':' || cmd, ', '), 'none'),
         case when count(*) = 1 and count(*) filter (where cmd = 'SELECT' and qual ilike '%app_is_admin%') = 1
              then 'PASS' else 'FAIL' end
  from pg_policies where schemaname = 'public' and tablename = 'product_daily'

  union all
  select 4, 'product_daily has no id / account / device / text column',
         coalesce(string_agg(column_name, ', '), case when to_regclass('public.product_daily') is null then 'table missing' else 'none' end),
         case when count(*) = 0 and to_regclass('public.product_daily') is not null then 'PASS' else 'FAIL' end
  from information_schema.columns
  where table_schema = 'public' and table_name = 'product_daily'
    and column_name ~ '(user|owner|install|session|device|account|email|ip|text|note)'

  union all
  select 5, 'all 3 functions exist and are SECURITY DEFINER',
         (select count(*) from fn where prosecdef)::text || ' / 3',
         case when (select count(*) from fn where prosecdef) = 3 then 'PASS' else 'FAIL' end

  union all
  select 6, 'all 3 pin search_path to public, pg_temp',
         (select count(*) from fn where 'search_path=public, pg_temp' = any (proconfig))::text || ' / 3',
         case when (select count(*) from fn where 'search_path=public, pg_temp' = any (proconfig)) = 3 then 'PASS' else 'FAIL' end

  union all
  select 7, 'pawpi_app may execute all 3',
         (select count(*) from fn where has_function_privilege('pawpi_app', oid, 'execute'))::text || ' / 3',
         case when (select count(*) from fn where has_function_privilege('pawpi_app', oid, 'execute')) = 3 then 'PASS' else 'FAIL' end

  union all
  select 8, 'PUBLIC, anon and authenticated may NOT execute any of them',
         coalesce((select string_agg(fn.proname || ':' || coalesce(nullif(a.grantee, 0)::regrole::text, 'PUBLIC'), ',')
                   from fn, aclexplode(coalesce((select proacl from pg_proc where oid = fn.oid), acldefault('f', 0::oid))) a
                   where a.privilege_type = 'EXECUTE'
                     and (a.grantee = 0 or a.grantee in (select oid from pg_roles where rolname in ('anon', 'authenticated')))),
                  'none'),
         case when (select count(*) from fn) = 3
               and not exists (select 1 from fn, aclexplode(coalesce((select proacl from pg_proc where oid = fn.oid), acldefault('f', 0::oid))) a
                               where a.privilege_type = 'EXECUTE'
                                 and (a.grantee = 0 or a.grantee in (select oid from pg_roles where rolname in ('anon', 'authenticated'))))
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
