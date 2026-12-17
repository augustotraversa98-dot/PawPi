-- Verification for migration 0221 (the per-pet forwarding address). Run AFTER applying 0221. EVERY row reads PASS.
-- Read-only (catalog queries only).
with t as (
  select c.oid, c.relrowsecurity, c.relforcerowsecurity
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
  where c.relname = 'pet_inbound_addresses' and c.relkind = 'r'
),
f as (
  select p.oid, p.prosecdef, p.proconfig
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
  where p.proname = 'app_inbound_address_pet'
),
checks as (
  select 1 as ord, 'pet_inbound_addresses exists' as check_name,
         (select case when exists (select 1 from t) then 'present' else 'missing' end) as detail,
         case when exists (select 1 from t) then 'PASS' else 'FAIL' end as status
  union all
  select 2, 'RLS enabled and forced',
         (select coalesce(relrowsecurity::text, '?') || '/' || coalesce(relforcerowsecurity::text, '?') from t),
         case when exists (select 1 from t where relrowsecurity and relforcerowsecurity) then 'PASS' else 'FAIL' end
  union all
  select 3, 'the owner-scoped policy is there and nothing reaches past it',
         (select coalesce(string_agg(policyname, ', ' order by policyname), 'none')
          from pg_policies where schemaname = 'public' and tablename = 'pet_inbound_addresses'),
         case when exists (select 1 from pg_policies
                           where schemaname = 'public' and tablename = 'pet_inbound_addresses'
                             and policyname = 'pet_inbound_addresses_owner_all')
               and (select count(*) from pg_policies
                    where schemaname = 'public' and tablename = 'pet_inbound_addresses'
                      and coalesce(qual, '') not like '%current_app_user_id()%') = 0
              then 'PASS' else 'FAIL' end
  union all
  select 4, 'a token can never be issued twice',
         (select coalesce(string_agg(conname, ', ' order by conname), 'none')
          from pg_constraint where conrelid = (select oid from t) and contype = 'u'),
         case when exists (select 1 from pg_constraint
                           where conrelid = (select oid from t) and contype = 'u'
                             and pg_get_constraintdef(oid) like '%token%')
              then 'PASS' else 'FAIL' end
  union all
  select 5, 'one live address per pet, and a revoked one does not block the next',
         (select coalesce(string_agg(indexname, ', ' order by indexname), 'none')
          from pg_indexes where schemaname = 'public' and tablename = 'pet_inbound_addresses'),
         case when exists (select 1 from pg_indexes
                           where schemaname = 'public' and tablename = 'pet_inbound_addresses'
                             and indexname = 'idx_pet_inbound_addresses_live'
                             and indexdef like '%revoked_at IS NULL%')
              then 'PASS' else 'FAIL' end
  union all
  select 6, 'the resolver exists, is DEFINER and pins its search path',
         (select coalesce(array_to_string(proconfig, ', '), 'no proconfig') from f),
         case when exists (select 1 from f
                           where prosecdef
                             and coalesce(array_to_string(proconfig, ','), '') like '%search_path=public, pg_temp%')
              then 'PASS' else 'FAIL' end
  union all
  select 7, 'only pawpi_app may call the resolver',
         (select coalesce(string_agg(grantee || ':' || privilege_type, ', ' order by grantee), 'none')
          from information_schema.routine_privileges
          where routine_schema = 'public' and routine_name = 'app_inbound_address_pet'),
         case when exists (select 1 from information_schema.routine_privileges
                           where routine_schema = 'public' and routine_name = 'app_inbound_address_pet'
                             and grantee = 'pawpi_app' and privilege_type = 'EXECUTE')
               and (select count(*) from information_schema.routine_privileges
                    where routine_schema = 'public' and routine_name = 'app_inbound_address_pet'
                      and grantee in ('anon', 'authenticated', 'PUBLIC')) = 0
              then 'PASS' else 'FAIL' end
  union all
  select 8, 'pawpi_app can read and write the table',
         (select coalesce(string_agg(distinct privilege_type, ', '), 'none')
          from information_schema.role_table_grants
          where table_schema = 'public' and grantee = 'pawpi_app' and table_name = 'pet_inbound_addresses'
            and privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')),
         case when (select count(distinct privilege_type)
                    from information_schema.role_table_grants
                    where table_schema = 'public' and grantee = 'pawpi_app' and table_name = 'pet_inbound_addresses'
                      and privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')) = 4
              then 'PASS' else 'FAIL' end
  union all
  select 9, 'nothing was granted to anon, authenticated or PUBLIC',
         (select coalesce(string_agg(distinct grantee, ', '), 'none')
          from information_schema.role_table_grants
          where table_schema = 'public' and table_name = 'pet_inbound_addresses'
            and grantee in ('anon', 'authenticated', 'PUBLIC')),
         case when (select count(*) from information_schema.role_table_grants
                    where table_schema = 'public' and table_name = 'pet_inbound_addresses'
                      and grantee in ('anon', 'authenticated', 'PUBLIC')) = 0
              then 'PASS' else 'FAIL' end
)
-- `status` MUST be the last column: the apply pipeline (scripts/db/migrate-plan.mjs, evaluateVerify) reads the last
-- cell of each CSV record and counts PASS from the header row onwards.
select ord, check_name, detail, status from checks order by ord;
