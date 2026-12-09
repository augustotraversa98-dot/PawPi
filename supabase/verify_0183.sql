-- Verification for migration 0183 (open-slot business search: app_providers_busy_windows).
-- Run AFTER applying 0183. EVERY row should read PASS (5 rows). Read-only: it inspects the catalog and calls nothing.
with
fn as (
  select p.oid, p.prosecdef, p.proconfig, p.provolatile
  from pg_proc p
  where p.oid = to_regprocedure('public.app_providers_busy_windows(integer[], timestamp with time zone, timestamp with time zone)')
),
checks as (
  select 1 as ord, 'app_providers_busy_windows(integer[], timestamptz, timestamptz) exists' as check_name,
         case when exists (select 1 from fn) then 'present' else 'missing' end as detail,
         case when exists (select 1 from fn) then 'PASS' else 'FAIL' end as status

  union all
  select 2, 'it is SECURITY DEFINER + STABLE',
         coalesce((select 'definer=' || prosecdef::text || ' volatile=' || provolatile::text from fn), 'missing'),
         case when exists (select 1 from fn where prosecdef and provolatile = 's') then 'PASS' else 'FAIL' end

  union all
  select 3, 'search_path is pinned to public, pg_temp',
         coalesce((select array_to_string(proconfig, ',') from fn), 'missing'),
         case when exists (select 1 from fn where proconfig @> array['search_path=public, pg_temp']) then 'PASS' else 'FAIL' end

  union all
  select 4, 'pawpi_app can execute it',
         coalesce((select has_function_privilege('pawpi_app', oid, 'execute')::text from fn), 'missing'),
         case when exists (select 1 from fn where has_function_privilege('pawpi_app', oid, 'execute')) then 'PASS' else 'FAIL' end

  union all
  select 5, 'PUBLIC / anon / authenticated cannot execute it',
         coalesce((select string_agg(r, ',') from fn, unnest(array['anon', 'authenticated']) r
                   where case when exists (select 1 from pg_roles where rolname = r)
                              then has_function_privilege(r, fn.oid, 'execute') else false end), 'none'),
         case when exists (select 1 from fn)
               and not exists (
                 select 1 from fn, unnest(array['anon', 'authenticated']) r
                 where case when exists (select 1 from pg_roles where rolname = r)
                            then has_function_privilege(r, fn.oid, 'execute') else false end)
               and not exists (
                 select 1 from fn, pg_proc pp, aclexplode(coalesce(pp.proacl, acldefault('f', pp.proowner))) a
                 where pp.oid = fn.oid and a.grantee = 0 and a.privilege_type = 'EXECUTE')
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
