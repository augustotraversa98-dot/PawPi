-- Verification for migration 0169 (app_admin_search_businesses). Run in the Supabase SQL editor AFTER applying 0168 and
-- 0169. EVERY row should read PASS (6 rows). Read-only: it inspects the catalog and calls nothing.
with
fn as (
  select p.oid, p.prosecdef, p.proconfig
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'app_admin_search_businesses'
),
checks as (
  select 1 as ord, 'the function exists and is SECURITY DEFINER' as check_name,
         coalesce((select 'definer=' || prosecdef::text from fn), '(missing)') as detail,
         case when exists (select 1 from fn where prosecdef) then 'PASS' else 'FAIL' end as status
  union all
  select 2, 'its search_path is pinned to public, pg_temp',
         coalesce((select array_to_string(proconfig, ',') from fn), '(none)'),
         case when exists (select 1 from fn where 'search_path=public, pg_temp' = any (proconfig)) then 'PASS' else 'FAIL' end
  union all
  select 3, 'pawpi_app may execute it',
         coalesce((select has_function_privilege('pawpi_app', oid, 'execute')::text from fn), '(missing)'),
         case when exists (select 1 from fn where has_function_privilege('pawpi_app', oid, 'execute')) then 'PASS' else 'FAIL' end
  union all
  select 4, 'PUBLIC, anon and authenticated may NOT execute it',
         coalesce((select string_agg(r.rolname, ',') from fn, pg_roles r
                   where r.rolname in ('anon', 'authenticated') and has_function_privilege(r.oid, fn.oid, 'execute')), 'none'),
         case when exists (select 1 from fn)
               and not exists (select 1 from fn, pg_roles r
                               where r.rolname in ('anon', 'authenticated') and has_function_privilege(r.oid, fn.oid, 'execute'))
               and not exists (select 1 from fn, aclexplode(coalesce((select proacl from pg_proc where oid = fn.oid), acldefault('f', 0::oid))) a
                               where a.grantee = 0 and a.privilege_type = 'EXECUTE')
              then 'PASS' else 'FAIL' end
  union all
  select 5, 'it checks app_admin_can(claims.read) first',
         coalesce((select case when pg_get_functiondef(oid) like '%if not app_admin_can(''claims.read'') then%' then 'yes' else 'no' end from fn), '(missing)'),
         case when exists (select 1 from fn where pg_get_functiondef(oid) like '%if not app_admin_can(''claims.read'') then%') then 'PASS' else 'FAIL' end
  union all
  select 6, 'it never returns the request evidence, note or any email',
         coalesce((select pg_get_function_result(oid) from fn), '(missing)'),
         case when exists (select 1 from fn
                           where pg_get_function_result(oid) not ilike '%email%'
                             and pg_get_functiondef(oid) not ilike '%''evidence''%'
                             and pg_get_functiondef(oid) not ilike '%''note''%')
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
