-- Verification for migration 0167 (app_admin_overview + app_admin_search_users). Run in the Supabase SQL editor AFTER
-- applying 0167. EVERY row should read PASS (8 rows). Read-only: it inspects the catalog and calls nothing.
with
fn as (
  select p.oid, p.proname, p.prosecdef, p.proconfig
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('app_admin_overview', 'app_admin_search_users')
),
checks as (
  select 1 as ord, 'app_admin_overview exists and is SECURITY DEFINER' as check_name,
         coalesce((select 'definer=' || prosecdef::text from fn where proname = 'app_admin_overview'), '(missing)') as detail,
         case when exists (select 1 from fn where proname = 'app_admin_overview' and prosecdef) then 'PASS' else 'FAIL' end as status

  union all
  select 2, 'app_admin_search_users exists and is SECURITY DEFINER',
         coalesce((select 'definer=' || prosecdef::text from fn where proname = 'app_admin_search_users'), '(missing)'),
         case when exists (select 1 from fn where proname = 'app_admin_search_users' and prosecdef) then 'PASS' else 'FAIL' end

  union all
  select 3, 'both pin search_path to public, pg_temp',
         coalesce((select string_agg(proname || '=' || coalesce(array_to_string(proconfig, ','), 'none'), ' ') from fn), '(none)'),
         case when (select count(*) from fn where 'search_path=public, pg_temp' = any (proconfig)) = 2 then 'PASS' else 'FAIL' end

  union all
  select 4, 'pawpi_app may execute both',
         coalesce((select string_agg(proname || '=' || has_function_privilege('pawpi_app', oid, 'execute')::text, ' ') from fn), '(missing)'),
         case when (select count(*) from fn where has_function_privilege('pawpi_app', oid, 'execute')) = 2 then 'PASS' else 'FAIL' end

  union all
  select 5, 'anon and authenticated may NOT execute either',
         coalesce((select string_agg(r.rolname || ':' || fn.proname, ',') from fn, pg_roles r
                   where r.rolname in ('anon', 'authenticated') and has_function_privilege(r.oid, fn.oid, 'execute')), 'none'),
         case when not exists (select 1 from fn, pg_roles r
                               where r.rolname in ('anon', 'authenticated') and has_function_privilege(r.oid, fn.oid, 'execute'))
              then 'PASS' else 'FAIL' end

  union all
  select 6, 'PUBLIC may NOT execute either',
         coalesce((select string_agg(fn.proname, ',') from fn, aclexplode(coalesce((select proacl from pg_proc where oid = fn.oid), acldefault('f', 0::oid))) a
                   where a.grantee = 0 and a.privilege_type = 'EXECUTE'), 'none'),
         case when not exists (select 1 from fn, aclexplode(coalesce((select proacl from pg_proc where oid = fn.oid), acldefault('f', 0::oid))) a
                               where a.grantee = 0 and a.privilege_type = 'EXECUTE')
              then 'PASS' else 'FAIL' end

  union all
  select 7, 'both check app_is_admin() first (the source says so)',
         coalesce((select string_agg(proname, ',') from fn where pg_get_functiondef(oid) like '%if not app_is_admin() then%'), 'none'),
         case when (select count(*) from fn where pg_get_functiondef(oid) like '%if not app_is_admin() then%') = 2 then 'PASS' else 'FAIL' end

  union all
  select 8, 'the user search never returns an email column',
         coalesce((select pg_get_function_result(oid) from fn where proname = 'app_admin_search_users'), '(missing)'),
         case when exists (select 1 from fn where proname = 'app_admin_search_users'
                           and pg_get_function_result(oid) not ilike '%email%') then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
