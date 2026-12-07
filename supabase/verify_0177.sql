-- Verification for migration 0177 (treatment reminders a vet sends). Run in the Supabase SQL editor AFTER applying 0177.
-- EVERY row should read PASS (7 rows). Read-only: it inspects the catalog, and writes nothing.
with
tbl as (
  select c.oid, c.relrowsecurity, c.relforcerowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'vet_care_plans' and c.relkind = 'r'
),
fns(name) as (
  values ('app_care_plan_can_send'), ('app_care_plan_access_live'), ('app_provider_send_care_plan'),
         ('app_provider_withdraw_care_plan'), ('app_respond_care_plan'), ('app_care_plans_on_grant_end'),
         ('app_care_plan_recipients')
),
checks as (
  select 1 as ord, 'vet_care_plans exists with RLS enabled AND forced' as check_name,
         coalesce((select 'enabled=' || relrowsecurity || ' forced=' || relforcerowsecurity from tbl), '(missing)') as detail,
         case when exists (select 1 from tbl where relrowsecurity and relforcerowsecurity) then 'PASS' else 'FAIL' end as status

  union all
  select 2, 'its only policies are the three SELECT policies (owner, family, provider staff)',
         coalesce((select string_agg(polname::text || ':' || polcmd::text, ',' order by polname) from pg_policy where polrelid = (select oid from tbl)), '(none)'),
         case when (select count(*) from pg_policy where polrelid = (select oid from tbl)) = 3
               and (select count(*) from pg_policy where polrelid = (select oid from tbl) and polcmd = 'r') = 3
              then 'PASS' else 'FAIL' end

  union all
  select 3, 'pawpi_app can read it but cannot insert, update, delete or truncate',
         'select=' || has_table_privilege('pawpi_app', 'public.vet_care_plans', 'select')
           || ' insert=' || has_table_privilege('pawpi_app', 'public.vet_care_plans', 'insert')
           || ' update=' || has_table_privilege('pawpi_app', 'public.vet_care_plans', 'update')
           || ' delete=' || has_table_privilege('pawpi_app', 'public.vet_care_plans', 'delete'),
         case when has_table_privilege('pawpi_app', 'public.vet_care_plans', 'select')
               and not has_table_privilege('pawpi_app', 'public.vet_care_plans', 'insert')
               and not has_table_privilege('pawpi_app', 'public.vet_care_plans', 'update')
               and not has_table_privilege('pawpi_app', 'public.vet_care_plans', 'delete')
               and not has_table_privilege('pawpi_app', 'public.vet_care_plans', 'truncate')
              then 'PASS' else 'FAIL' end

  union all
  select 4, 'the 7 functions are SECURITY DEFINER with a pinned search_path',
         (select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname in (select name from fns) and p.prosecdef
            and 'search_path=public, pg_temp' = any (p.proconfig)) || '/7',
         case when (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname = 'public' and p.proname in (select name from fns) and p.prosecdef
                      and 'search_path=public, pg_temp' = any (p.proconfig)) = 7
              then 'PASS' else 'FAIL' end

  union all
  select 5, 'the 7 functions: pawpi_app may execute, anon/authenticated/PUBLIC may not',
         (select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname in (select name from fns)
            and has_function_privilege('pawpi_app', p.oid, 'execute')
            and not exists (select 1 from pg_roles r where r.rolname in ('anon', 'authenticated')
                              and has_function_privilege(r.rolname, p.oid, 'execute'))
            and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                            where a.grantee = 0 and a.privilege_type = 'EXECUTE')) || '/7',
         case when (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname = 'public' and p.proname in (select name from fns)
                      and has_function_privilege('pawpi_app', p.oid, 'execute')
                      and not exists (select 1 from pg_roles r where r.rolname in ('anon', 'authenticated')
                                        and has_function_privilege(r.rolname, p.oid, 'execute'))
                      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                                      where a.grantee = 0 and a.privilege_type = 'EXECUTE')) = 7
              then 'PASS' else 'FAIL' end

  union all
  select 6, 'access ending withdraws waiting plans (trigger on care_access_grants)',
         coalesce((select tg.tgname::text from pg_trigger tg join pg_class c on c.oid = tg.tgrelid
                   where c.relname = 'care_access_grants' and tg.tgname = 'care_access_grants_end_care_plans' and not tg.tgisinternal), '(missing)'),
         case when exists (select 1 from pg_trigger tg join pg_class c on c.oid = tg.tgrelid
                           where c.relname = 'care_access_grants' and tg.tgname = 'care_access_grants_end_care_plans' and not tg.tgisinternal)
              then 'PASS' else 'FAIL' end

  union all
  select 7, 'notifications accept care_plan_sent and care_plan_answered',
         coalesce((select left(pg_get_constraintdef(oid), 60) || '…' from pg_constraint where conname = 'notifications_type_check'), '(missing)'),
         case when (select pg_get_constraintdef(oid) from pg_constraint where conname = 'notifications_type_check') like '%care_plan_sent%'
               and (select pg_get_constraintdef(oid) from pg_constraint where conname = 'notifications_type_check') like '%care_plan_answered%'
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
