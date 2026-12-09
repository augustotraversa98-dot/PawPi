-- verify_0173.sql — run right after 0173_provider_sites.sql in the Supabase SQL editor.
-- Every row must read PASS.
select 1 as ord,
       'provider_sites exists' as check_name,
       coalesce(to_regclass('public.provider_sites')::text, 'missing') as detail,
       case when to_regclass('public.provider_sites') is not null then 'PASS' else 'FAIL' end as status
union all
select 2,
       'RLS enabled and forced',
       coalesce(max(relrowsecurity::text || '/' || relforcerowsecurity::text), 'missing'),
       case when bool_and(relrowsecurity and relforcerowsecurity) then 'PASS' else 'FAIL' end
from pg_class where oid = to_regclass('public.provider_sites')
union all
select 3,
       'read + admin policies present',
       string_agg(policyname, ', ' order by policyname),
       case when count(*) filter (where policyname in ('provider_sites_read', 'provider_sites_admin_all')) = 2
            then 'PASS' else 'FAIL' end
from pg_policies where schemaname = 'public' and tablename = 'provider_sites'
union all
select 4,
       'no grants to anon / authenticated / PUBLIC',
       count(*)::text || ' grant(s)',
       case when count(*) = 0 then 'PASS' else 'FAIL' end
from information_schema.role_table_grants
where table_schema = 'public' and table_name = 'provider_sites'
  and grantee in ('anon', 'authenticated', 'PUBLIC')
union all
select 5,
       'pawpi_app can read and write',
       (has_table_privilege('pawpi_app', 'public.provider_sites', 'select')
         and has_table_privilege('pawpi_app', 'public.provider_sites', 'insert')
         and has_table_privilege('pawpi_app', 'public.provider_sites', 'update'))::text,
       case when has_table_privilege('pawpi_app', 'public.provider_sites', 'select')
             and has_table_privilege('pawpi_app', 'public.provider_sites', 'insert')
             and has_table_privilege('pawpi_app', 'public.provider_sites', 'update')
            then 'PASS' else 'FAIL' end
order by ord;
