-- Verification for migration 0188 (a vet changes a treatment it sent; the owner accepts or declines the change).
-- Run in the Supabase SQL editor AFTER applying 0188. EVERY row should read PASS (7 rows). Read-only: it inspects the catalog, and writes nothing.
with
tbl as (
  select c.oid, c.relrowsecurity, c.relforcerowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'vet_care_plan_changes' and c.relkind = 'r'
),
fns(name) as (
  values ('app_provider_update_care_plan'), ('app_respond_care_plan_change'), ('app_care_plan_changes_on_grant_end'),
         ('app_care_plan_change_recipients')
),
checks as (
  select 1 as ord, 'vet_care_plan_changes exists with RLS enabled AND forced' as check_name,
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
         'select=' || has_table_privilege('pawpi_app', 'public.vet_care_plan_changes', 'select')
           || ' insert=' || has_table_privilege('pawpi_app', 'public.vet_care_plan_changes', 'insert')
           || ' update=' || has_table_privilege('pawpi_app', 'public.vet_care_plan_changes', 'update')
           || ' delete=' || has_table_privilege('pawpi_app', 'public.vet_care_plan_changes', 'delete'),
         case when has_table_privilege('pawpi_app', 'public.vet_care_plan_changes', 'select')
               and not has_table_privilege('pawpi_app', 'public.vet_care_plan_changes', 'insert')
               and not has_table_privilege('pawpi_app', 'public.vet_care_plan_changes', 'update')
               and not has_table_privilege('pawpi_app', 'public.vet_care_plan_changes', 'delete')
               and not has_table_privilege('pawpi_app', 'public.vet_care_plan_changes', 'truncate')
              then 'PASS' else 'FAIL' end

  union all
  select 4, 'the 4 functions are SECURITY DEFINER with a pinned search_path',
         (select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname in (select name from fns) and p.prosecdef
            and 'search_path=public, pg_temp' = any (p.proconfig)) || '/4',
         case when (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname = 'public' and p.proname in (select name from fns) and p.prosecdef
                      and 'search_path=public, pg_temp' = any (p.proconfig)) = 4
              then 'PASS' else 'FAIL' end

  union all
  select 5, 'the 4 functions: pawpi_app may execute, anon/authenticated/PUBLIC may not',
         (select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public' and p.proname in (select name from fns)
            and has_function_privilege('pawpi_app', p.oid, 'execute')
            and not exists (select 1 from pg_roles r where r.rolname in ('anon', 'authenticated')
                              and has_function_privilege(r.rolname, p.oid, 'execute'))
            and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                            where a.grantee = 0 and a.privilege_type = 'EXECUTE')) || '/4',
         case when (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname = 'public' and p.proname in (select name from fns)
                      and has_function_privilege('pawpi_app', p.oid, 'execute')
                      and not exists (select 1 from pg_roles r where r.rolname in ('anon', 'authenticated')
                                        and has_function_privilege(r.rolname, p.oid, 'execute'))
                      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                                      where a.grantee = 0 and a.privilege_type = 'EXECUTE')) = 4
              then 'PASS' else 'FAIL' end

  union all
  select 6, 'access ending withdraws waiting changes (trigger on care_access_grants)',
         coalesce((select tg.tgname::text from pg_trigger tg join pg_class c on c.oid = tg.tgrelid
                   where c.relname = 'care_access_grants' and tg.tgname = 'care_access_grants_end_care_plan_changes' and not tg.tgisinternal), '(missing)'),
         case when exists (select 1 from pg_trigger tg join pg_class c on c.oid = tg.tgrelid
                           where c.relname = 'care_access_grants' and tg.tgname = 'care_access_grants_end_care_plan_changes' and not tg.tgisinternal)
              then 'PASS' else 'FAIL' end

  union all
  select 7, 'at most one change waits per treatment (partial unique index)',
         coalesce((select relname::text from pg_class where relname = 'uq_vet_care_plan_changes_one_waiting' and relkind = 'i'), '(missing)'),
         case when exists (select 1 from pg_class where relname = 'uq_vet_care_plan_changes_one_waiting' and relkind = 'i')
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
