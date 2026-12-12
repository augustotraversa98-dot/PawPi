-- Verification for migration 0202 (vet visit summaries). Run AFTER applying 0202. EVERY row should read PASS.
-- Read-only (catalog queries only).
with t as (
  select c.oid, c.relrowsecurity, c.relforcerowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'vet_visit_summaries' and c.relkind = 'r'
),
f as (
  select p.oid, p.prosecdef, p.proconfig
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'app_provider_booked_pet'
),
checks as (
  select 1 as ord, 'vet_visit_summaries exists' as check_name,
         case when exists (select 1 from t) then 'present' else 'missing' end as detail,
         case when exists (select 1 from t) then 'PASS' else 'FAIL' end as status
  union all
  select 2, 'vet_visit_summaries has RLS enabled and forced',
         coalesce((select relrowsecurity::text || ' / ' || relforcerowsecurity::text from t), 'missing'),
         case when (select relrowsecurity and relforcerowsecurity from t) then 'PASS' else 'FAIL' end
  union all
  select 3, 'vet_visit_summaries has the staff, owner and family policies',
         (select string_agg(policyname, ', ' order by policyname) from pg_policies
          where schemaname = 'public' and tablename = 'vet_visit_summaries'),
         case when (select count(*) from pg_policies
                    where schemaname = 'public' and tablename = 'vet_visit_summaries'
                      and policyname in ('vet_visit_summaries_staff_all', 'vet_visit_summaries_owner_select',
                                         'vet_visit_summaries_family_select')) = 3 then 'PASS' else 'FAIL' end
  union all
  select 4, 'app_provider_booked_pet is SECURITY DEFINER with a pinned search_path',
         coalesce((select prosecdef::text || ' / ' || coalesce(array_to_string(proconfig, ','), 'no config') from f), 'missing'),
         case when (select prosecdef and array_to_string(proconfig, ',') like '%search_path=public, pg_temp%' from f)
              then 'PASS' else 'FAIL' end
  union all
  select 5, 'app_provider_booked_pet: pawpi_app may execute, PUBLIC may not',
         coalesce((select has_function_privilege('pawpi_app', oid, 'execute')::text || ' / public='
                          || coalesce((select bool_or(a.grantee = 0) from aclexplode((select proacl from pg_proc where oid = f.oid)) a), false)::text
                   from f), 'missing'),
         case when (select has_function_privilege('pawpi_app', oid, 'execute') from f)
                   and not coalesce((select bool_or(a.grantee = 0) from f, aclexplode((select proacl from pg_proc where oid = f.oid)) a), true)
              then 'PASS' else 'FAIL' end
  union all
  select 6, 'vet_visit_summaries is not granted to anon / authenticated',
         coalesce((select string_agg(grantee || ':' || privilege_type, ', ') from information_schema.role_table_grants
                   where table_schema = 'public' and table_name = 'vet_visit_summaries'
                     and grantee in ('anon', 'authenticated', 'PUBLIC')), 'none'),
         case when not exists (select 1 from information_schema.role_table_grants
                               where table_schema = 'public' and table_name = 'vet_visit_summaries'
                                 and grantee in ('anon', 'authenticated', 'PUBLIC')) then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
