-- Verification for migration 0178 (pet species). Run in the Supabase SQL editor AFTER applying 0178.
-- EVERY row should read PASS (8 rows). Read-only: it inspects the catalog and the pets table and calls nothing.
with
fn as (
  select p.oid, p.proname, p.prosecdef, p.proconfig
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'app_admin_pets_by_species'
),
col as (
  select is_nullable, column_default
  from information_schema.columns
  where table_schema = 'public' and table_name = 'pets' and column_name = 'species'
),
checks as (
  select 1 as ord, 'pets.species is NOT NULL with default dog' as check_name,
         coalesce((select 'nullable=' || is_nullable || ' default=' || coalesce(column_default, 'none') from col), '(missing)') as detail,
         case when exists (select 1 from col where is_nullable = 'NO' and column_default like '''dog''%') then 'PASS' else 'FAIL' end as status

  union all
  select 2, 'pets_species_check exists and lists the 8 keys',
         coalesce((select pg_get_constraintdef(oid) from pg_constraint
                   where conname = 'pets_species_check' and conrelid = 'public.pets'::regclass), '(missing)'),
         case when exists (select 1 from pg_constraint
                           where conname = 'pets_species_check' and conrelid = 'public.pets'::regclass
                             and pg_get_constraintdef(oid) like '%small_mammal%'
                             and pg_get_constraintdef(oid) like '%other%') then 'PASS' else 'FAIL' end

  union all
  select 3, 'no pet has a species outside the list',
         (select count(*)::text from pets
          where species not in ('dog', 'cat', 'bird', 'horse', 'reptile', 'small_mammal', 'fish', 'other')) || ' rows',
         case when not exists (select 1 from pets
                               where species not in ('dog', 'cat', 'bird', 'horse', 'reptile', 'small_mammal', 'fish', 'other'))
              then 'PASS' else 'FAIL' end

  union all
  select 4, 'app_admin_pets_by_species exists and is SECURITY DEFINER',
         coalesce((select 'definer=' || prosecdef::text from fn), '(missing)'),
         case when exists (select 1 from fn where prosecdef) then 'PASS' else 'FAIL' end

  union all
  select 5, 'it pins search_path to public, pg_temp',
         coalesce((select array_to_string(proconfig, ',') from fn), '(missing)'),
         case when exists (select 1 from fn where 'search_path=public, pg_temp' = any (proconfig)) then 'PASS' else 'FAIL' end

  union all
  select 6, 'pawpi_app may execute it',
         coalesce((select has_function_privilege('pawpi_app', oid, 'execute')::text from fn), '(missing)'),
         case when exists (select 1 from fn where has_function_privilege('pawpi_app', oid, 'execute')) then 'PASS' else 'FAIL' end

  union all
  select 7, 'PUBLIC, anon and authenticated may NOT execute it',
         coalesce((select string_agg(r.rolname, ',') from fn, pg_roles r
                   where r.rolname in ('anon', 'authenticated') and has_function_privilege(r.oid, fn.oid, 'execute')), 'none')
         || ' / public=' || coalesce((select count(*)::text from fn, aclexplode(coalesce((select proacl from pg_proc where oid = fn.oid), acldefault('f', 0::oid))) a
                                      where a.grantee = 0 and a.privilege_type = 'EXECUTE'), '0'),
         case when not exists (select 1 from fn, pg_roles r
                               where r.rolname in ('anon', 'authenticated') and has_function_privilege(r.oid, fn.oid, 'execute'))
               and not exists (select 1 from fn, aclexplode(coalesce((select proacl from pg_proc where oid = fn.oid), acldefault('f', 0::oid))) a
                               where a.grantee = 0 and a.privilege_type = 'EXECUTE')
              then 'PASS' else 'FAIL' end

  union all
  select 8, 'it checks app_is_admin() first (the source says so)',
         coalesce((select 'yes' from fn where pg_get_functiondef(oid) like '%if not app_is_admin() then%'), 'no'),
         case when exists (select 1 from fn where pg_get_functiondef(oid) like '%if not app_is_admin() then%') then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
