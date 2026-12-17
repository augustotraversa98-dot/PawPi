-- Verification for migration 0222 (a clinic asks a family to link a pet it already has). Run AFTER applying 0222.
-- EVERY row should read PASS. Read-only (catalog queries only).
with fns(name, args) as (
  values ('app_clinic_link_request', 2), ('app_clinic_link_cancel', 1),
         ('app_clinic_link_pending', 0), ('app_clinic_link_decide', 3)
),
f as (
  select p.oid, p.proname, p.proacl, array_to_string(p.proconfig, ',') as config
  from pg_proc p join fns on fns.name = p.proname and fns.args = p.pronargs
  where p.pronamespace = 'public'::regnamespace
),
checks as (
  select 1 as ord, 'the table is there with RLS enabled AND forced' as check_name,
         (select coalesce(string_agg(relname || ': rls=' || relrowsecurity || ' forced=' || relforcerowsecurity, ', '), 'missing')
          from pg_class where relname = 'clinic_link_requests' and relnamespace = 'public'::regnamespace) as detail,
         case when exists (select 1 from pg_class where relname = 'clinic_link_requests'
                             and relnamespace = 'public'::regnamespace
                             and relrowsecurity and relforcerowsecurity) then 'PASS' else 'FAIL' end as status
  union all
  select 2, 'only the family and that clinic''s active staff can read a request',
         (select coalesce(string_agg(policyname || ' (' || cmd || ')', ', ' order by policyname), 'none')
          from pg_policies where schemaname = 'public' and tablename = 'clinic_link_requests'),
         case when (select count(*) from pg_policies where schemaname = 'public' and tablename = 'clinic_link_requests') = 1
               and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'clinic_link_requests'
                             and cmd = 'SELECT' and qual like '%current_app_user_id()%'
                             and qual like '%app_is_active_staff_of%') then 'PASS' else 'FAIL' end
  union all
  select 3, 'nobody can write it directly: there is no INSERT, UPDATE or DELETE policy',
         (select coalesce(string_agg(distinct cmd, ', '), 'none') from pg_policies
          where schemaname = 'public' and tablename = 'clinic_link_requests'),
         case when not exists (select 1 from pg_policies where schemaname = 'public'
                                 and tablename = 'clinic_link_requests' and cmd <> 'SELECT') then 'PASS' else 'FAIL' end
  union all
  select 4, 'one open request per patient',
         (select coalesce(string_agg(indexname::text, ', '), 'none') from pg_indexes
          where schemaname = 'public' and indexname = 'uq_clinic_link_requests_open'),
         case when exists (select 1 from pg_indexes where schemaname = 'public'
                             and indexname = 'uq_clinic_link_requests_open'
                             and indexdef like 'CREATE UNIQUE INDEX%'
                             and indexdef like '%status = ''pending''%') then 'PASS' else 'FAIL' end
  union all
  select 5, 'the four functions exist once, pin their search_path, and only pawpi_app can run them',
         (select coalesce(string_agg(proname::text, ', ' order by proname::text), 'none') from f),
         case when (select count(*) from f where config like '%search_path=%'
                      and has_function_privilege('pawpi_app', oid, 'execute') and proacl is not null
                      and not exists (select 1 from aclexplode(proacl) a where a.grantee = 0)) = 4
               and (select count(*) from pg_proc where pronamespace = 'public'::regnamespace
                      and proname in (select name from fns)) = 4 then 'PASS' else 'FAIL' end
  union all
  select 6, 'no grant of the table to anon, authenticated or PUBLIC',
         (select coalesce(string_agg(grantee || ':' || privilege_type, ', '), 'none')
          from information_schema.role_table_grants
          where table_schema = 'public' and table_name = 'clinic_link_requests'
            and grantee in ('anon', 'authenticated', 'PUBLIC')),
         case when not exists (select 1 from information_schema.role_table_grants
                                 where table_schema = 'public' and table_name = 'clinic_link_requests'
                                   and grantee in ('anon', 'authenticated', 'PUBLIC')) then 'PASS' else 'FAIL' end
  union all
  select 7, 'the bell accepts clinic_link_request',
         (select pg_get_constraintdef(oid) from pg_constraint where conname = 'notifications_type_check'),
         case when (select pg_get_constraintdef(oid) from pg_constraint where conname = 'notifications_type_check')
                   like '%clinic_link_request%' then 'PASS' else 'FAIL' end
)
select ord, check_name, status, detail from checks order by ord;
