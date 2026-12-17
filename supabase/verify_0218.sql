-- Verification for migration 0218 (zip members and resuming an import). Run AFTER applying 0218.
-- EVERY row should read PASS. Read-only (catalog queries only).
with cols as (
  select column_name, is_nullable from information_schema.columns
  where table_schema = 'public' and table_name = 'clinic_imports'
    and column_name in ('member_name', 'content_hash')
),
checks as (
  select 1 as ord, 'both columns exist' as check_name,
         (select coalesce(string_agg(column_name, ', ' order by column_name), 'missing') from cols) as detail,
         case when (select count(*) from cols) = 2 then 'PASS' else 'FAIL' end as status
  union all
  select 2, 'both are nullable, so every import before this one is still valid',
         (select coalesce(string_agg(column_name || '=' || is_nullable, ', ' order by column_name), 'none') from cols),
         case when (select count(*) from cols where is_nullable = 'YES') = 2 then 'PASS' else 'FAIL' end
  union all
  select 3, 'the index for finding the same file again exists',
         (select coalesce(string_agg(indexname, ', '), 'missing') from pg_indexes
          where schemaname = 'public' and indexname = 'idx_clinic_imports_content'),
         case when exists (select 1 from pg_indexes
                           where schemaname = 'public' and indexname = 'idx_clinic_imports_content')
              then 'PASS' else 'FAIL' end
  union all
  select 4, 'clinic_imports still forces row level security',
         (select coalesce(string_agg(relname::text, ', '), 'none') from pg_class
          where relnamespace = 'public'::regnamespace and relname = 'clinic_imports' and relforcerowsecurity),
         case when exists (select 1 from pg_class
                           where relnamespace = 'public'::regnamespace and relname = 'clinic_imports'
                             and relforcerowsecurity) then 'PASS' else 'FAIL' end
  union all
  select 5, 'no grant was widened to anon or authenticated',
         (select coalesce(string_agg(distinct grantee, ', '), 'none') from information_schema.role_table_grants
          where table_schema = 'public' and table_name = 'clinic_imports' and grantee in ('anon', 'authenticated', 'PUBLIC')),
         case when exists (select 1 from information_schema.role_table_grants
                           where table_schema = 'public' and table_name = 'clinic_imports'
                             and grantee in ('anon', 'authenticated', 'PUBLIC'))
              then 'FAIL' else 'PASS' end
)
select check_name, detail, status from checks order by ord;
