-- Verification for migration 0199 (MercadoPago token refresh: app_mp_accounts_due_for_refresh + app_mp_store_refreshed_token).
-- Run in the Supabase SQL editor AFTER applying 0199 (the db-migrate workflow runs it automatically). EVERY row should read PASS.
-- Read-only (catalog queries only; calls neither function). Safe to run any number of times.
with
fns as (
  select p.oid, p.oid::regprocedure::text as signature, p.proname, p.proowner, p.proacl, p.prosecdef, p.proconfig
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and p.proname in ('app_mp_accounts_due_for_refresh', 'app_mp_store_refreshed_token')
),
checks as (
  select 1 as ord, 'both functions exist with the expected signatures' as check_name,
         (select count(*) from fns)::text || ' / 2 found' as detail,
         case when to_regprocedure('app_mp_accounts_due_for_refresh(integer)') is not null
               and to_regprocedure('app_mp_store_refreshed_token(integer,text,text,jsonb)') is not null
               and (select count(*) from fns) = 2 then 'PASS' else 'FAIL' end as status

  union all
  select 2, 'both are SECURITY DEFINER',
         count(*) filter (where prosecdef)::text || ' / ' || count(*)::text,
         case when count(*) = 2 and bool_and(prosecdef) then 'PASS' else 'FAIL' end
  from fns

  union all
  select 3, 'both pin search_path = public, pg_temp',
         coalesce(string_agg(proname || ': ' || coalesce(array_to_string(proconfig, ' '), '(none)'), '; '), '(no functions)'),
         case when count(*) = 2
               and bool_and(exists (select 1 from unnest(coalesce(proconfig, '{}')) c
                                    where replace(c, ' ', '') = 'search_path=public,pg_temp')) then 'PASS' else 'FAIL' end
  from fns

  union all
  select 4, 'pawpi_app can EXECUTE both',
         count(*) filter (where has_function_privilege('pawpi_app', oid, 'EXECUTE'))::text || ' / ' || count(*)::text,
         case when count(*) = 2 and bool_and(has_function_privilege('pawpi_app', oid, 'EXECUTE')) then 'PASS' else 'FAIL' end
  from fns

  union all
  select 5, 'PUBLIC has no EXECUTE on either',
         count(*)::text || ' function(s) executable by PUBLIC',
         case when (select count(*) from fns) = 2 and count(*) = 0 then 'PASS' else 'FAIL' end
  from fns f
  where exists (select 1 from aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) a
                where a.grantee = 0 and a.privilege_type = 'EXECUTE')

  union all
  select 6, 'anon / authenticated have no EXECUTE on either (roles absent = PASS)',
         count(*)::text || ' grant(s)',
         case when (select count(*) from fns) = 2 and count(*) = 0 then 'PASS' else 'FAIL' end
  from fns f
  join pg_roles r on r.rolname in ('anon', 'authenticated')
  where has_function_privilege(r.oid, f.oid, 'EXECUTE')

  union all
  select 7, 'EXECUTE is granted to pawpi_app only (no other non-owner role can run them)',
         coalesce(string_agg(distinct g.rolname, ', '), '(none besides owner)'),
         case when (select count(*) from fns) = 2 and count(*) = 0 then 'PASS' else 'FAIL' end
  from fns f
  cross join lateral aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) a
  join pg_roles g on g.oid = a.grantee
  where a.privilege_type = 'EXECUTE'
    and g.oid <> f.proowner
    and g.rolname not in ('pawpi_app', 'service_role', 'supabase_admin', 'postgres')
)
select ord, check_name, detail, status from checks order by ord;
