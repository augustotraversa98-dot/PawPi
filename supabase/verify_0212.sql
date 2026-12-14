-- Verification for migration 0212 (the importer's tables). Run AFTER applying 0212. EVERY row should read PASS.
-- Read-only (catalog queries only).
with tabs(name) as (
  values ('clinic_imports'), ('clinic_import_rows')
),
t as (
  select tabs.name, c.oid, c.relrowsecurity, c.relforcerowsecurity
  from tabs
  left join pg_class c on c.relname = tabs.name and c.relkind = 'r'
  left join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
),
fks(name) as (
  values ('clinic_clients_import_fk'), ('clinic_patients_import_fk'),
         ('clinic_visits_import_fk'), ('clinic_treatments_import_fk')
),
checks as (
  select 1 as ord, 'both import tables exist' as check_name,
         (select coalesce(string_agg(name, ', ' order by name), 'none') from t where oid is not null) as detail,
         case when (select count(*) from t where oid is not null) = 2 then 'PASS' else 'FAIL' end as status
  union all
  select 2, 'RLS enabled and forced on both',
         (select coalesce(string_agg(name || '=' || coalesce(relrowsecurity::text, '?') || '/'
                                     || coalesce(relforcerowsecurity::text, '?'), ', ' order by name), 'none') from t),
         case when (select count(*) from t where relrowsecurity and relforcerowsecurity) = 2 then 'PASS' else 'FAIL' end
  union all
  select 3, 'each has its active-staff policy',
         (select coalesce(string_agg(tablename || ':' || policyname, ', ' order by tablename), 'none')
          from pg_policies where schemaname = 'public' and tablename in (select name from tabs)),
         case when (select count(*) from pg_policies
                    where schemaname = 'public' and tablename in (select name from tabs)
                      and policyname in ('clinic_imports_staff_all', 'clinic_import_rows_staff_all')) = 2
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
  select 5, 'the raw row is kept as jsonb, so nothing an import read wrongly is lost',
         (select coalesce(string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attname), 'none')
          from pg_class k
          join pg_namespace n on n.oid = k.relnamespace and n.nspname = 'public'
          join pg_attribute a on a.attrelid = k.oid and a.attnum > 0 and not a.attisdropped
          where k.relname = 'clinic_import_rows' and a.attname in ('raw', 'parsed', 'proposed', 'issues')),
         case when (select count(*)
                    from pg_class k
                    join pg_namespace n on n.oid = k.relnamespace and n.nspname = 'public'
                    join pg_attribute a on a.attrelid = k.oid and a.attnum > 0 and not a.attisdropped
                    where k.relname = 'clinic_import_rows'
                      and a.attname in ('raw', 'parsed', 'proposed', 'issues')
                      and format_type(a.atttypid, a.atttypmod) = 'jsonb') = 4
              then 'PASS' else 'FAIL' end
  union all
  select 6, 'all four import_id foreign keys are in place',
         (select coalesce(string_agg(conname, ', ' order by conname), 'none')
          from pg_constraint where conname in (select name from fks)),
         case when (select count(*) from pg_constraint where conname in (select name from fks)) = 4
              then 'PASS' else 'FAIL' end
  union all
  select 7, 'every import_id foreign key is SET NULL, so undoing the record cannot delete a history',
         (select coalesce(string_agg(conname || '=' || confdeltype::text, ', ' order by conname), 'none')
          from pg_constraint where conname in (select name from fks)),
         case when (select count(*) from pg_constraint
                    where conname in (select name from fks) and confdeltype = 'n') = 4
              then 'PASS' else 'FAIL' end
  union all
  select 8, 'a row of a file cannot be stored twice',
         (select coalesce(pg_get_constraintdef(oid), 'missing')
          from pg_constraint where conname = 'clinic_import_rows_unique'),
         case when exists (select 1 from pg_constraint where conname = 'clinic_import_rows_unique')
              then 'PASS' else 'FAIL' end
  union all
  select 9, 'pawpi_app can read and write both tables',
         (select coalesce(string_agg(distinct table_name || ':' || privilege_type, ', '), 'none')
          from information_schema.role_table_grants
          where table_schema = 'public' and grantee = 'pawpi_app'
            and table_name in (select name from tabs)
            and privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')),
         case when (select count(distinct table_name || privilege_type)
                    from information_schema.role_table_grants
                    where table_schema = 'public' and grantee = 'pawpi_app'
                      and table_name in (select name from tabs)
                      and privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')) = 8
              then 'PASS' else 'FAIL' end
  union all
  select 10, 'nothing was granted to anon, authenticated or PUBLIC',
         (select coalesce(string_agg(distinct grantee, ', '), 'none')
          from information_schema.role_table_grants
          where table_schema = 'public' and table_name in (select name from tabs)
            and grantee in ('anon', 'authenticated', 'PUBLIC')),
         case when (select count(*) from information_schema.role_table_grants
                    where table_schema = 'public' and table_name in (select name from tabs)
                      and grantee in ('anon', 'authenticated', 'PUBLIC')) = 0
              then 'PASS' else 'FAIL' end
)
-- `status` MUST be the last column: the apply pipeline (scripts/db/migrate-plan.mjs, evaluateVerify) reads the last
-- cell of each CSV record, treats a last cell of "status" as the header, and counts PASS from there. With status in
-- any other position it finds no header, reads 0 rows and refuses to apply the migration (which is what happened to
-- 0211: run 49165284417 stopped at "0 PASS, 0 not PASS" before touching the database).
select ord, check_name, detail, status from checks order by ord;
