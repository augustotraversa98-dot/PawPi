-- Verification for migration 0223 (accent-insensitive search). Run AFTER applying 0223.
-- EVERY row should read PASS. Read-only (catalog queries only).
with f as (
  select p.oid, p.proname, p.proacl, array_to_string(p.proconfig, ',') as config
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname = 'app_unaccent' and p.pronargs = 1
),
checks as (
  select 1 as ord, 'the unaccent extension is installed' as check_name,
         (select coalesce(string_agg(extname, ', '), 'missing') from pg_extension where extname = 'unaccent') as detail,
         case when exists (select 1 from pg_extension where extname = 'unaccent') then 'PASS' else 'FAIL' end as status
  union all
  select 2, 'app_unaccent exists once, pins search_path, and only pawpi_app can run it',
         (select coalesce(string_agg(proname::text, ', '), 'none') from f),
         case when (select count(*) from f where config like '%search_path=%'
                      and has_function_privilege('pawpi_app', oid, 'execute') and proacl is not null
                      and not exists (select 1 from aclexplode(proacl) a where a.grantee = 0)) = 1
               and (select count(*) from f) = 1 then 'PASS' else 'FAIL' end
  union all
  select 3, 'it actually folds accents',
         (select app_unaccent('Ágatha')),
         case when (select app_unaccent('Ágatha')) = 'Agatha' then 'PASS' else 'FAIL' end
  union all
  select 4, 'pawpi_app can see the extensions schema (app_unaccent runs as the caller, not as its definer)',
         'has_schema_privilege: ' || has_schema_privilege('pawpi_app', 'extensions', 'USAGE'),
         case when has_schema_privilege('pawpi_app', 'extensions', 'USAGE') then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
