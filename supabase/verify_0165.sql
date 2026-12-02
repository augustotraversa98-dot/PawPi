-- Verification for migration 0165 (app_media_refs_in_use). Run in the Supabase SQL editor AFTER applying 0165.
-- EVERY row should read PASS (6 rows). Read-only: it only calls the function with made-up paths that no row can use.
with
fn as (
  select p.oid, p.prosecdef, p.proconfig, p.provolatile
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'app_media_refs_in_use'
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
                   where r.rolname in ('anon', 'authenticated') and has_function_privilege(r.oid, fn.oid, 'execute')), 'none')
           || ' / public=' || coalesce((select (exists (select 1 from fn, aclexplode(coalesce((select proacl from pg_proc where oid = fn.oid), acldefault('f', 0::oid))) a
                                                        where a.grantee = 0 and a.privilege_type = 'EXECUTE'))::text), '?'),
         case when exists (select 1 from fn)
               and not exists (select 1 from fn, pg_roles r
                               where r.rolname in ('anon', 'authenticated') and has_function_privilege(r.oid, fn.oid, 'execute'))
               and not exists (select 1 from fn, aclexplode(coalesce((select proacl from pg_proc where oid = fn.oid), acldefault('f', 0::oid))) a
                               where a.grantee = 0 and a.privilege_type = 'EXECUTE')
              then 'PASS' else 'FAIL' end

  union all
  select 5, 'a path no row uses comes back as NOT in use',
         array_to_string(public.app_media_refs_in_use(array['uploads/00000000-verify-0165-unused.jpg']), ',', '(null)'),
         case when cardinality(public.app_media_refs_in_use(array['uploads/00000000-verify-0165-unused.jpg'])) = 0
              then 'PASS' else 'FAIL' end

  union all
  select 6, 'fail-safe: a blank or odd-shaped path comes back as IN use (kept)',
         array_to_string(public.app_media_refs_in_use(array['', '../x', 'other/abc.jpg']), ',', '(null)'),
         case when cardinality(public.app_media_refs_in_use(array['', '../x', 'other/abc.jpg'])) = 3
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
