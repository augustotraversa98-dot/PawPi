-- Verification for migration 0200 (booking payment hold, hold release, payment tracing, booking_payment_expired).
-- Run AFTER applying 0200 (the db-migrate workflow runs it automatically). EVERY row should read PASS.
-- Read-only (catalog queries only; never calls a function). Safe to run any number of times.
with
fn as (
  select p.oid, p.proowner, p.proacl, p.prosecdef, p.proconfig, p.prosrc
  from pg_proc p
  where p.oid = to_regprocedure('app_providers_busy_windows(integer[],timestamp with time zone,timestamp with time zone)')
),
checks as (
  select 1 as ord, 'app_providers_busy_windows exists with the 0183 signature' as check_name,
         (select count(*) from fn)::text || ' / 1 found' as detail,
         case when (select count(*) from fn) = 1 then 'PASS' else 'FAIL' end as status

  union all
  select 2, 'it carries the 0200 payment hold (unpaid requested bookings release after 30 minutes)',
         case when bool_or(prosrc like '%payment hold (0200)%') then 'hold clause present' else 'hold clause missing' end,
         case when count(*) = 1 and bool_and(prosrc like '%payment hold (0200)%')
                   and bool_and(prosrc like '%interval ''30 minutes''%') then 'PASS' else 'FAIL' end
  from fn

  union all
  select 3, 'still SECURITY DEFINER with search_path = public, pg_temp',
         coalesce(string_agg(coalesce(array_to_string(proconfig, ' '), '(none)'), '; '), '(no function)'),
         case when count(*) = 1 and bool_and(prosecdef)
               and bool_and(exists (select 1 from unnest(coalesce(proconfig, '{}')) c
                                    where replace(c, ' ', '') = 'search_path=public,pg_temp')) then 'PASS' else 'FAIL' end
  from fn

  union all
  select 4, 'pawpi_app can EXECUTE it',
         count(*) filter (where has_function_privilege('pawpi_app', oid, 'EXECUTE'))::text || ' / ' || count(*)::text,
         case when count(*) = 1 and bool_and(has_function_privilege('pawpi_app', oid, 'EXECUTE')) then 'PASS' else 'FAIL' end
  from fn

  union all
  select 5, 'PUBLIC has no EXECUTE',
         count(*)::text || ' PUBLIC grant(s)',
         case when (select count(*) from fn) = 1 and count(*) = 0 then 'PASS' else 'FAIL' end
  from fn f
  where exists (select 1 from aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) a
                where a.grantee = 0 and a.privilege_type = 'EXECUTE')

  union all
  select 6, 'anon / authenticated have no EXECUTE (roles absent = PASS)',
         count(*)::text || ' grant(s)',
         case when (select count(*) from fn) = 1 and count(*) = 0 then 'PASS' else 'FAIL' end
  from fn f
  join pg_roles r on r.rolname in ('anon', 'authenticated')
  where has_function_privilege(r.oid, f.oid, 'EXECUTE')
)
,
fns2 as (
  select p.oid, p.proowner, p.proacl, p.prosecdef, p.proconfig
  from pg_proc p
  where p.oid in (to_regprocedure('app_release_unpaid_booking_holds(integer)'),
                  to_regprocedure('app_record_rail_payment(integer,text,timestamp with time zone,text)'))
),
checks2 as (
  select 7 as ord, 'app_release_unpaid_booking_holds + app_record_rail_payment exist' as check_name,
         (select count(*) from fns2)::text || ' / 2 found' as detail,
         case when (select count(*) from fns2) = 2 then 'PASS' else 'FAIL' end as status
  union all
  select 8, 'both SECURITY DEFINER with search_path = public, pg_temp',
         count(*) filter (where prosecdef and exists (select 1 from unnest(coalesce(proconfig, '{}')) c
                                                      where replace(c, ' ', '') = 'search_path=public,pg_temp'))::text || ' / 2',
         case when count(*) = 2 and bool_and(prosecdef and exists (select 1 from unnest(coalesce(proconfig, '{}')) c
                                                      where replace(c, ' ', '') = 'search_path=public,pg_temp')) then 'PASS' else 'FAIL' end
  from fns2
  union all
  select 9, 'pawpi_app can EXECUTE both, PUBLIC / anon / authenticated cannot',
         count(*) filter (where has_function_privilege('pawpi_app', oid, 'EXECUTE'))::text || ' / 2 for pawpi_app',
         case when count(*) = 2
               and bool_and(has_function_privilege('pawpi_app', oid, 'EXECUTE'))
               and not bool_or(exists (select 1 from aclexplode(coalesce(proacl, acldefault('f', proowner))) a
                                        where a.grantee = 0 and a.privilege_type = 'EXECUTE'))
               and not bool_or(exists (select 1 from pg_roles r where r.rolname in ('anon','authenticated')
                                        and has_function_privilege(r.oid, oid, 'EXECUTE')))
              then 'PASS' else 'FAIL' end
  from fns2
  union all
  select 10, 'payments has rail_payment_id, paid_at, payment_method',
         count(*)::text || ' / 3 columns',
         case when count(*) = 3 then 'PASS' else 'FAIL' end
  from information_schema.columns
  where table_schema = 'public' and table_name = 'payments'
    and column_name in ('rail_payment_id', 'paid_at', 'payment_method')
  union all
  select 11, 'notifications accept booking_payment_expired',
         case when bool_or(pg_get_constraintdef(c.oid) like '%booking_payment_expired%') then 'type allowed' else 'type missing' end,
         case when bool_or(pg_get_constraintdef(c.oid) like '%booking_payment_expired%') then 'PASS' else 'FAIL' end
  from pg_constraint c
  where c.conname = 'notifications_type_check'
)
select ord, check_name, detail, status from (select * from checks union all select * from checks2) x order by ord;
