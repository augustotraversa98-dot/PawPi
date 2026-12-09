-- Verification for migration 0180 (change history values + revert). Run in the Supabase SQL editor AFTER applying 0180.
-- EVERY row should read PASS (6 rows). Read-only: it inspects the catalog and writes nothing.
with
tbl as (
  select c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'pet_record_changes' and c.relkind = 'r'
),
fns as (
  select p.oid, p.proname, p.prosecdef, p.proconfig, p.proacl, p.proowner
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('app_record_change_log', 'app_record_change_revert')
),
checks as (
  select 1 as ord, 'pet_record_changes.changed_values exists (jsonb)' as check_name,
         coalesce((select data_type from information_schema.columns
                   where table_schema = 'public' and table_name = 'pet_record_changes' and column_name = 'changed_values'),
                  '(missing)') as detail,
         case when exists (select 1 from information_schema.columns
                           where table_schema = 'public' and table_name = 'pet_record_changes'
                             and column_name = 'changed_values' and data_type = 'jsonb')
              then 'PASS' else 'FAIL' end as status

  union all
  select 2, 'pet_record_changes still has only its two SELECT policies and pawpi_app still cannot write it',
         (select count(*)::text from pg_policy where polrelid = (select oid from tbl)) || ' policies, insert='
           || has_table_privilege('pawpi_app', 'public.pet_record_changes', 'insert')
           || ' update=' || has_table_privilege('pawpi_app', 'public.pet_record_changes', 'update'),
         case when (select count(*) from pg_policy where polrelid = (select oid from tbl)) = 2
               and (select count(*) from pg_policy where polrelid = (select oid from tbl) and polcmd = 'r') = 2
               and not has_table_privilege('pawpi_app', 'public.pet_record_changes', 'insert')
               and not has_table_privilege('pawpi_app', 'public.pet_record_changes', 'update')
               and not has_table_privilege('pawpi_app', 'public.pet_record_changes', 'delete')
              then 'PASS' else 'FAIL' end

  union all
  select 3, 'app_record_change_log writes changed_values and is still SECURITY DEFINER with a pinned search_path',
         coalesce((select 'definer=' || prosecdef || ' config=' || coalesce(array_to_string(proconfig, ','), '(none)')
                   from fns where proname = 'app_record_change_log'), '(missing)'),
         case when exists (select 1 from fns where proname = 'app_record_change_log' and prosecdef
                             and 'search_path=public, pg_temp' = any (proconfig)
                             and pg_get_functiondef(oid) like '%changed_values%')
              then 'PASS' else 'FAIL' end

  union all
  select 4, 'app_record_change_revert is SECURITY INVOKER with a pinned search_path',
         coalesce((select 'definer=' || prosecdef || ' config=' || coalesce(array_to_string(proconfig, ','), '(none)')
                   from fns where proname = 'app_record_change_revert'), '(missing)'),
         case when exists (select 1 from fns where proname = 'app_record_change_revert' and not prosecdef
                             and 'search_path=public, pg_temp' = any (proconfig))
              then 'PASS' else 'FAIL' end

  union all
  select 5, 'both functions: pawpi_app may execute; PUBLIC, anon and authenticated may not',
         (select string_agg(proname || '=' || has_function_privilege('pawpi_app', oid, 'execute'), ', ') from fns),
         case when (select count(*) from fns f
                    where has_function_privilege('pawpi_app', f.oid, 'execute')
                      and not exists (select 1 from pg_roles r where r.rolname in ('anon', 'authenticated')
                                        and has_function_privilege(r.rolname, f.oid, 'execute'))
                      and not exists (select 1 from aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) a
                                      where a.grantee = 0 and a.privilege_type = 'EXECUTE')) = 2
              then 'PASS' else 'FAIL' end

  union all
  select 6, 'the change-log trigger is still on all 9 clinical tables',
         (select count(*)::text from pg_trigger tg join pg_class c on c.oid = tg.tgrelid
          where not tg.tgisinternal and tg.tgname = 'zz_record_change_log') || '/9',
         case when (select count(*) from pg_trigger tg join pg_class c on c.oid = tg.tgrelid
                    where not tg.tgisinternal and tg.tgname = 'zz_record_change_log') = 9
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
