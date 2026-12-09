-- Verification for migration 0176 (record change history). Run in the Supabase SQL editor AFTER applying 0176.
-- EVERY row should read PASS (8 rows). Read-only: it inspects the catalog and counts rows, and writes nothing.
with
clinical(t) as (
  values ('pet_allergies'), ('pet_conditions'), ('pet_surgeries'), ('pet_lab_results'), ('vet_notes'),
         ('vet_documents'), ('pet_vaccinations'), ('pet_medications'), ('pet_medical_profiles')
),
tbl as (
  select c.oid, c.relrowsecurity, c.relforcerowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'pet_record_changes' and c.relkind = 'r'
),
checks as (
  select 1 as ord, 'pet_record_changes exists with RLS enabled AND forced' as check_name,
         coalesce((select 'enabled=' || relrowsecurity || ' forced=' || relforcerowsecurity from tbl), '(missing)') as detail,
         case when exists (select 1 from tbl where relrowsecurity and relforcerowsecurity) then 'PASS' else 'FAIL' end as status

  union all
  select 2, 'its only policies are the two SELECT policies (owner, family)',
         coalesce((select string_agg(polname::text || ':' || polcmd::text, ',' order by polname) from pg_policy where polrelid = (select oid from tbl)), '(none)'),
         case when (select count(*) from pg_policy where polrelid = (select oid from tbl)) = 2
               and (select count(*) from pg_policy where polrelid = (select oid from tbl) and polcmd = 'r') = 2
              then 'PASS' else 'FAIL' end

  union all
  select 3, 'pawpi_app can read it but cannot insert, update, delete or truncate',
         'select=' || has_table_privilege('pawpi_app', 'public.pet_record_changes', 'select')
           || ' insert=' || has_table_privilege('pawpi_app', 'public.pet_record_changes', 'insert')
           || ' update=' || has_table_privilege('pawpi_app', 'public.pet_record_changes', 'update')
           || ' delete=' || has_table_privilege('pawpi_app', 'public.pet_record_changes', 'delete'),
         case when has_table_privilege('pawpi_app', 'public.pet_record_changes', 'select')
               and not has_table_privilege('pawpi_app', 'public.pet_record_changes', 'insert')
               and not has_table_privilege('pawpi_app', 'public.pet_record_changes', 'update')
               and not has_table_privilege('pawpi_app', 'public.pet_record_changes', 'delete')
               and not has_table_privilege('pawpi_app', 'public.pet_record_changes', 'truncate')
              then 'PASS' else 'FAIL' end

  union all
  select 4, 'updated_by_user_id exists on all 9 clinical tables',
         (select count(*)::text from information_schema.columns
          where table_schema = 'public' and column_name = 'updated_by_user_id' and table_name in (select t from clinical)) || '/9',
         case when (select count(*) from information_schema.columns
                    where table_schema = 'public' and column_name = 'updated_by_user_id' and table_name in (select t from clinical)) = 9
              then 'PASS' else 'FAIL' end

  union all
  select 5, 'both triggers on all 9 clinical tables',
         (select count(*)::text from pg_trigger tg join pg_class c on c.oid = tg.tgrelid
          where not tg.tgisinternal and c.relname in (select t from clinical)
            and tg.tgname in ('zz_record_stamp_edit', 'zz_record_change_log')) || '/18',
         case when (select count(*) from pg_trigger tg join pg_class c on c.oid = tg.tgrelid
                    where not tg.tgisinternal and c.relname in (select t from clinical)
                      and tg.tgname in ('zz_record_stamp_edit', 'zz_record_change_log')) = 18
              then 'PASS' else 'FAIL' end

  union all
  select 6, 'app_record_change_log is SECURITY DEFINER with a pinned search_path',
         coalesce((select 'definer=' || p.prosecdef || ' config=' || coalesce(array_to_string(p.proconfig, ','), '(none)')
                   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                   where n.nspname = 'public' and p.proname = 'app_record_change_log'), '(missing)'),
         case when exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                           where n.nspname = 'public' and p.proname = 'app_record_change_log' and p.prosecdef
                             and 'search_path=public, pg_temp' = any (p.proconfig))
              then 'PASS' else 'FAIL' end

  union all
  select 7, 'the 5 new functions: pawpi_app may execute, anon/authenticated/PUBLIC may not',
         (select string_agg(p.proname || '=' || has_function_privilege('pawpi_app', p.oid, 'execute')
                   || '/' || coalesce((select bool_or(has_function_privilege(r.rolname, p.oid, 'execute'))::text
                                       from pg_roles r where r.rolname in ('anon', 'authenticated')), 'n/a'), ', ')
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace
          where n.nspname = 'public'
            and p.proname in ('app_record_change_log', 'app_record_stamp_edit', 'app_record_stamp_edit_nodel', 'app_record_editable_fields', 'app_record_actor')),
         case when (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                    where n.nspname = 'public'
                      and p.proname in ('app_record_change_log', 'app_record_stamp_edit', 'app_record_stamp_edit_nodel', 'app_record_editable_fields', 'app_record_actor')
                      and has_function_privilege('pawpi_app', p.oid, 'execute')
                      and not exists (select 1 from pg_roles r where r.rolname in ('anon', 'authenticated')
                                        and has_function_privilege(r.rolname, p.oid, 'execute'))
                      and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                                      where a.grantee = 0 and a.privilege_type = 'EXECUTE')) = 5
              then 'PASS' else 'FAIL' end

  union all
  select 8, 'backfill: every existing record has its "added" row',
         (select count(*)::text from pet_record_changes where action = 'added') || ' added rows',
         case when not exists (
           select 1 from (
             select 'allergy' as ty, id from pet_allergies
             union all select 'condition', id from pet_conditions
             union all select 'surgery', id from pet_surgeries
             union all select 'lab_result', id from pet_lab_results
             union all select 'vet_note', id from vet_notes
             union all select 'document', id from vet_documents
             union all select 'vaccination', id from pet_vaccinations where deleted_at is null
             union all select 'medication', id from pet_medications where deleted_at is null
           ) r
           where not exists (select 1 from pet_record_changes c where c.record_type = r.ty and c.record_id = r.id)
         ) then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
