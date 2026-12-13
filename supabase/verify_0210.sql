-- Verification for migration 0210 (the clinic file). Run AFTER applying 0210. EVERY row should read PASS.
-- Read-only (catalog queries only).
with tabs(name) as (
  values ('clinic_clients'), ('clinic_patients'), ('clinic_visits'), ('clinic_treatments')
),
t as (
  select tabs.name, c.oid, c.relrowsecurity, c.relforcerowsecurity
  from tabs
  left join pg_class c on c.relname = tabs.name and c.relkind = 'r'
  left join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
),
checks as (
  select 1 as ord, 'all four clinic tables exist' as check_name,
         (select coalesce(string_agg(name, ', ' order by name), 'none') from t where oid is not null) as detail,
         case when (select count(*) from t where oid is not null) = 4 then 'PASS' else 'FAIL' end as status
  union all
  select 2, 'RLS enabled and forced on all four',
         (select coalesce(string_agg(name || '=' || coalesce(relrowsecurity::text, '?') || '/'
                                     || coalesce(relforcerowsecurity::text, '?'), ', ' order by name), 'none') from t),
         case when (select count(*) from t where relrowsecurity and relforcerowsecurity) = 4 then 'PASS' else 'FAIL' end
  union all
  select 3, 'each has its staff policy',
         (select coalesce(string_agg(tablename || ':' || policyname, ', ' order by tablename), 'none')
          from pg_policies where schemaname = 'public' and tablename in (select name from tabs)),
         case when (select count(*) from pg_policies
                    where schemaname = 'public' and tablename in (select name from tabs)
                      and policyname in ('clinic_clients_staff_all', 'clinic_patients_staff_all',
                                         'clinic_visits_staff_all', 'clinic_treatments_staff_all')) = 4
              then 'PASS' else 'FAIL' end
  union all
  select 4, 'no policy on these tables grants more than active staff',
         (select coalesce(string_agg(tablename || ':' || policyname, ', ' order by tablename), 'none')
          from pg_policies
          where schemaname = 'public' and tablename in (select name from tabs)
            and coalesce(qual, '') not like '%app_is_active_staff_of%'),
         case when (select count(*) from pg_policies
                    where schemaname = 'public' and tablename in (select name from tabs)
                      and coalesce(qual, '') not like '%app_is_active_staff_of%') = 0
              then 'PASS' else 'FAIL' end
  union all
  select 5, 'pawpi_app holds DML on all four',
         (select coalesce(string_agg(name || '=' ||
                   case when has_table_privilege('pawpi_app', oid, 'select, insert, update, delete')
                        then 'yes' else 'NO' end, ', ' order by name), 'none')
          from t where oid is not null),
         case when (select count(*) from t
                    where oid is not null
                      and has_table_privilege('pawpi_app', oid, 'select, insert, update, delete')) = 4
              then 'PASS' else 'FAIL' end
  union all
  select 6, 'no grant to anon / authenticated / PUBLIC on these tables',
         (select coalesce(string_agg(distinct table_name || ':' || grantee, ', '), 'none')
          from information_schema.role_table_grants
          where table_schema = 'public' and table_name in (select name from tabs)
            and grantee in ('anon', 'authenticated', 'PUBLIC')),
         case when (select count(*) from information_schema.role_table_grants
                    where table_schema = 'public' and table_name in (select name from tabs)
                      and grantee in ('anon', 'authenticated', 'PUBLIC')) = 0
              then 'PASS' else 'FAIL' end
  union all
  select 7, 'a claimed patient always carries both pet_id and claimed_at',
         (select coalesce(string_agg(conname, ', '), 'missing') from pg_constraint
          where conrelid = (select oid from t where name = 'clinic_patients')
            and conname = 'clinic_patients_claim_check'),
         case when exists (select 1 from pg_constraint
                           where conrelid = (select oid from t where name = 'clinic_patients')
                             and conname = 'clinic_patients_claim_check')
              then 'PASS' else 'FAIL' end
  union all
  select 8, 'every clinic table can be swept by import_id (undo an import)',
         (select coalesce(string_agg(indexname, ', ' order by indexname), 'none') from pg_indexes
          where schemaname = 'public' and indexname in ('idx_clinic_clients_import', 'idx_clinic_patients_import',
                                                        'idx_clinic_visits_import', 'idx_clinic_treatments_import')),
         case when (select count(*) from pg_indexes
                    where schemaname = 'public'
                      and indexname in ('idx_clinic_clients_import', 'idx_clinic_patients_import',
                                        'idx_clinic_visits_import', 'idx_clinic_treatments_import')) = 4
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
