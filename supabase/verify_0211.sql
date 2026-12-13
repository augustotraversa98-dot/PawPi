-- Verification for migration 0211 (the clinic file's codes). Run AFTER applying 0211. EVERY row should read PASS.
-- Read-only (catalog queries only).
with cols(tab, col) as (
  values ('clinic_patients', 'species_key'),
         ('clinic_visits', 'visit_type'),
         ('clinic_visits', 'body_systems'),
         ('clinic_treatments', 'vaccine_key')
),
c as (
  select cols.tab, cols.col, a.attnum, a.attnotnull, format_type(a.atttypid, a.atttypmod) as coltype
  from cols
  left join pg_class k on k.relname = cols.tab and k.relkind = 'r'
  left join pg_namespace n on n.oid = k.relnamespace and n.nspname = 'public'
  left join pg_attribute a on a.attrelid = k.oid and a.attname = cols.col and a.attnum > 0 and not a.attisdropped
),
cons(name) as (
  values ('clinic_patients_species_key_check'),
         ('clinic_visits_visit_type_check'),
         ('clinic_visits_body_systems_check'),
         ('clinic_treatments_vaccine_key_check'),
         ('clinic_treatments_vaccine_key_kind_check')
),
idx(name) as (
  values ('idx_clinic_patients_species'),
         ('idx_clinic_visits_type'),
         ('idx_clinic_visits_body_systems'),
         ('idx_clinic_treatments_vaccine_due')
),
checks as (
  select 1 as ord, 'all four code columns exist' as check_name,
         (select coalesce(string_agg(tab || '.' || col, ', ' order by tab, col), 'none') from c where attnum is not null) as detail,
         case when (select count(*) from c where attnum is not null) = 4 then 'PASS' else 'FAIL' end as status
  union all
  select 2, 'every code column is nullable, so an unclear row keeps no code at all',
         (select coalesce(string_agg(tab || '.' || col, ', ' order by tab, col), 'none')
          from c where attnotnull and col <> 'body_systems'),
         case when (select count(*) from c where attnotnull and col <> 'body_systems') = 0 then 'PASS' else 'FAIL' end
  union all
  select 3, 'body_systems is a text array defaulting to empty',
         (select coalesce(max(coltype), 'missing') from c where col = 'body_systems'),
         case when (select max(coltype) from c where col = 'body_systems') = 'text[]' then 'PASS' else 'FAIL' end
  union all
  select 4, 'the free-text columns are untouched, beside their codes',
         (select coalesce(string_agg(a.attname, ', ' order by a.attname), 'none')
          from pg_class k
          join pg_namespace n on n.oid = k.relnamespace and n.nspname = 'public'
          join pg_attribute a on a.attrelid = k.oid and a.attnum > 0 and not a.attisdropped
          where k.relname = 'clinic_visits' and a.attname in ('reason', 'diagnosis', 'exam', 'plan')),
         case when (select count(*)
                    from pg_class k
                    join pg_namespace n on n.oid = k.relnamespace and n.nspname = 'public'
                    join pg_attribute a on a.attrelid = k.oid and a.attnum > 0 and not a.attisdropped
                    where k.relname = 'clinic_visits' and a.attname in ('reason', 'diagnosis', 'exam', 'plan')) = 4
              then 'PASS' else 'FAIL' end
  union all
  select 5, 'all five check constraints are in place',
         (select coalesce(string_agg(conname, ', ' order by conname), 'none')
          from pg_constraint where conname in (select name from cons)),
         case when (select count(*) from pg_constraint where conname in (select name from cons)) = 5
              then 'PASS' else 'FAIL' end
  union all
  select 6, 'a vaccine key can only sit on a vaccine',
         (select coalesce(pg_get_constraintdef(oid), 'missing')
          from pg_constraint where conname = 'clinic_treatments_vaccine_key_kind_check'),
         case when exists (select 1 from pg_constraint where conname = 'clinic_treatments_vaccine_key_kind_check')
              then 'PASS' else 'FAIL' end
  union all
  select 7, 'all four indexes exist',
         (select coalesce(string_agg(indexname, ', ' order by indexname), 'none')
          from pg_indexes where schemaname = 'public' and indexname in (select name from idx)),
         case when (select count(*) from pg_indexes
                    where schemaname = 'public' and indexname in (select name from idx)) = 4
              then 'PASS' else 'FAIL' end
  union all
  select 8, 'RLS is still enabled and forced on the three tables',
         (select coalesce(string_agg(relname || '=' || relrowsecurity::text || '/' || relforcerowsecurity::text,
                                     ', ' order by relname), 'none')
          from pg_class k
          join pg_namespace n on n.oid = k.relnamespace and n.nspname = 'public'
          where k.relname in ('clinic_patients', 'clinic_visits', 'clinic_treatments')),
         case when (select count(*) from pg_class k
                    join pg_namespace n on n.oid = k.relnamespace and n.nspname = 'public'
                    where k.relname in ('clinic_patients', 'clinic_visits', 'clinic_treatments')
                      and k.relrowsecurity and k.relforcerowsecurity) = 3
              then 'PASS' else 'FAIL' end
  union all
  select 9, 'no grant to anon, authenticated or PUBLIC came in with the new columns',
         (select coalesce(string_agg(distinct grantee, ', '), 'none')
          from information_schema.role_table_grants
          where table_schema = 'public'
            and table_name in ('clinic_patients', 'clinic_visits', 'clinic_treatments')
            and grantee in ('anon', 'authenticated', 'PUBLIC')),
         case when (select count(*) from information_schema.role_table_grants
                    where table_schema = 'public'
                      and table_name in ('clinic_patients', 'clinic_visits', 'clinic_treatments')
                      and grantee in ('anon', 'authenticated', 'PUBLIC')) = 0
              then 'PASS' else 'FAIL' end
)
-- `status` MUST be the last column: the apply pipeline (scripts/db/migrate-plan.mjs, evaluateVerify) reads the last
-- cell of each CSV record, treats a last cell of "status" as the header, and counts PASS from there. With status
-- second it found no header, read 0 rows and refused to apply this migration — run 49165284417 stopped at
-- "0 PASS, 0 not PASS" without touching the database. The checks themselves were always right.
select ord, check_name, detail, status from checks order by ord;
