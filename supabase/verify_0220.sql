-- Verification for migration 0220 (the owner's record inbox). Run AFTER applying 0220. EVERY row should read PASS.
-- Read-only (catalog queries only).
with t as (
  select c.oid, c.relrowsecurity, c.relforcerowsecurity
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
  where c.relname = 'pet_record_imports' and c.relkind = 'r'
),
checks as (
  select 1 as ord, 'pet_record_imports exists' as check_name,
         (select case when exists (select 1 from t) then 'present' else 'missing' end) as detail,
         case when exists (select 1 from t) then 'PASS' else 'FAIL' end as status
  union all
  select 2, 'RLS enabled and forced',
         (select coalesce(relrowsecurity::text, '?') || '/' || coalesce(relforcerowsecurity::text, '?') from t),
         case when exists (select 1 from t where relrowsecurity and relforcerowsecurity) then 'PASS' else 'FAIL' end
  union all
  select 3, 'the owner-scoped policy is there',
         (select coalesce(string_agg(policyname, ', ' order by policyname), 'none')
          from pg_policies where schemaname = 'public' and tablename = 'pet_record_imports'),
         case when exists (select 1 from pg_policies
                           where schemaname = 'public' and tablename = 'pet_record_imports'
                             and policyname = 'pet_record_imports_owner_all')
              then 'PASS' else 'FAIL' end
  union all
  select 4, 'no policy on the table reaches past its own owner',
         (select coalesce(string_agg(policyname, ', ' order by policyname), 'none')
          from pg_policies
          where schemaname = 'public' and tablename = 'pet_record_imports'
            and coalesce(qual, '') not like '%current_app_user_id()%'),
         case when (select count(*) from pg_policies
                    where schemaname = 'public' and tablename = 'pet_record_imports'
                      and coalesce(qual, '') not like '%current_app_user_id()%') = 0
              then 'PASS' else 'FAIL' end
  union all
  select 5, 'the proposal is kept as jsonb',
         (select coalesce(string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attname), 'none')
          from pg_attribute a
          where a.attrelid = (select oid from t) and a.attnum > 0 and not a.attisdropped
            and a.attname = 'proposal'),
         case when exists (select 1 from pg_attribute a
                           where a.attrelid = (select oid from t) and a.attname = 'proposal'
                             and format_type(a.atttypid, a.atttypmod) = 'jsonb')
              then 'PASS' else 'FAIL' end
  union all
  select 6, 'every proposal knows its pet (pet_id is NOT NULL)',
         (select case when a.attnotnull then 'not null' else 'nullable' end
          from pg_attribute a where a.attrelid = (select oid from t) and a.attname = 'pet_id'),
         case when exists (select 1 from pg_attribute a
                           where a.attrelid = (select oid from t) and a.attname = 'pet_id' and a.attnotnull)
              then 'PASS' else 'FAIL' end
  union all
  select 7, 'a document that arrived but has not been read yet can be stored (status pending)',
         (select coalesce(substring(pg_get_constraintdef(oid) from 'pending'), 'missing')
          from pg_constraint
          where conrelid = (select oid from t) and conname = 'pet_record_imports_status_check'),
         case when exists (select 1 from pg_constraint
                           where conrelid = (select oid from t)
                             and conname = 'pet_record_imports_status_check'
                             and pg_get_constraintdef(oid) like '%pending%')
              then 'PASS' else 'FAIL' end
  union all
  select 8, 'source and status are constrained',
         (select coalesce(string_agg(conname, ', ' order by conname), 'none')
          from pg_constraint
          where conrelid = (select oid from t)
            and conname in ('pet_record_imports_source_check', 'pet_record_imports_status_check')),
         case when (select count(*) from pg_constraint
                    where conrelid = (select oid from t)
                      and conname in ('pet_record_imports_source_check', 'pet_record_imports_status_check')) = 2
              then 'PASS' else 'FAIL' end
  union all
  select 9, 'deleting the stored document leaves the proposal (SET NULL), it does not delete it',
         (select coalesce(string_agg(conname || '=' || confdeltype::text, ', ' order by conname), 'none')
          from pg_constraint
          where conrelid = (select oid from t) and contype = 'f'
            and conname like '%document_id%'),
         case when (select count(*) from pg_constraint
                    where conrelid = (select oid from t) and contype = 'f'
                      and conname like '%document_id%' and confdeltype = 'n') = 1
              then 'PASS' else 'FAIL' end
  union all
  select 10, 'the inbox query has its index',
         (select coalesce(string_agg(indexname, ', ' order by indexname), 'none')
          from pg_indexes where schemaname = 'public' and tablename = 'pet_record_imports'),
         case when exists (select 1 from pg_indexes
                           where schemaname = 'public' and tablename = 'pet_record_imports'
                             and indexname = 'idx_pet_record_imports_owner_status')
              then 'PASS' else 'FAIL' end
  union all
  select 11, 'the bell accepts record_import_ready',
         (select coalesce(substring(pg_get_constraintdef(oid) from 'record_import_ready'), 'missing')
          from pg_constraint where conname = 'notifications_type_check'),
         case when exists (select 1 from pg_constraint
                           where conname = 'notifications_type_check'
                             and pg_get_constraintdef(oid) like '%record_import_ready%')
              then 'PASS' else 'FAIL' end
  union all
  select 12, 'the bell still accepts the types it accepted before',
         (select case when pg_get_constraintdef(oid) like '%care_plan_sent%'
                       and pg_get_constraintdef(oid) like '%report_resolved%'
                       and pg_get_constraintdef(oid) like '%pet_share_invite%'
                      then 'all present' else 'A TYPE WAS LOST' end
          from pg_constraint where conname = 'notifications_type_check'),
         case when exists (select 1 from pg_constraint
                           where conname = 'notifications_type_check'
                             and pg_get_constraintdef(oid) like '%care_plan_sent%'
                             and pg_get_constraintdef(oid) like '%report_resolved%'
                             and pg_get_constraintdef(oid) like '%pet_share_invite%')
              then 'PASS' else 'FAIL' end
  union all
  select 13, 'pawpi_app can read and write it',
         (select coalesce(string_agg(distinct privilege_type, ', '), 'none')
          from information_schema.role_table_grants
          where table_schema = 'public' and grantee = 'pawpi_app' and table_name = 'pet_record_imports'
            and privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')),
         case when (select count(distinct privilege_type)
                    from information_schema.role_table_grants
                    where table_schema = 'public' and grantee = 'pawpi_app' and table_name = 'pet_record_imports'
                      and privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')) = 4
              then 'PASS' else 'FAIL' end
  union all
  select 14, 'nothing was granted to anon, authenticated or PUBLIC',
         (select coalesce(string_agg(distinct grantee, ', '), 'none')
          from information_schema.role_table_grants
          where table_schema = 'public' and table_name = 'pet_record_imports'
            and grantee in ('anon', 'authenticated', 'PUBLIC')),
         case when (select count(*) from information_schema.role_table_grants
                    where table_schema = 'public' and table_name = 'pet_record_imports'
                      and grantee in ('anon', 'authenticated', 'PUBLIC')) = 0
              then 'PASS' else 'FAIL' end
)
-- `status` MUST be the last column: the apply pipeline (scripts/db/migrate-plan.mjs, evaluateVerify) reads the last
-- cell of each CSV record and counts PASS from the header row onwards.
select ord, check_name, detail, status from checks order by ord;
