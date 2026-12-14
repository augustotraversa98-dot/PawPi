-- Verification for migration 0215 (vet-to-owner invitations). Run AFTER applying 0215. EVERY row should read PASS.
-- Read-only (catalog queries only).
with tabs(name) as (
  values ('clinic_owner_invites'), ('clinic_owner_invite_patients'), ('clinic_patient_links'),
         ('clinic_record_copies'), ('clinic_invite_opt_outs')
),
t as (
  select tabs.name, k.oid, k.relrowsecurity, k.relforcerowsecurity,
         (select count(*) from pg_policy p where p.polrelid = k.oid) as policies
  from tabs
  left join pg_class k on k.relname = tabs.name and k.relkind = 'r' and k.relnamespace = 'public'::regnamespace
),
fns(name) as (
  values ('clinic_link_guard'), ('clinic_invite_state'), ('clinic_account_holds_email'), ('app_clinic_invite_create'),
         ('app_clinic_invite_sent'), ('app_clinic_invite_cancel'), ('app_clinic_invite_preview'),
         ('app_clinic_invite_confirm_start'), ('app_clinic_invite_accept'), ('app_clinic_invite_decline'),
         ('app_clinic_invite_opt_out'), ('app_clinic_linked_history'), ('app_clinic_patient_unlink')
),
f as (
  select p.oid, p.proname, p.prosecdef, p.proacl, array_to_string(p.proconfig, ',') as config
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in (select name from fns)
),
checks as (
  select 1 as ord, 'all five tables exist with RLS enabled, forced and a policy' as check_name,
         (select coalesce(string_agg(name, ', ' order by name), 'none') from t
          where relrowsecurity and relforcerowsecurity and policies > 0) as detail,
         case when (select count(*) from t where relrowsecurity and relforcerowsecurity and policies > 0) = 5
              then 'PASS' else 'FAIL' end as status
  union all
  select 2, 'all thirteen functions exist and pin their search_path',
         (select count(*)::text from f where config like '%search_path=%'),
         case when (select count(*) from f where config like '%search_path=%') = 13 and (select count(*) from f) = 13
              then 'PASS' else 'FAIL' end
  union all
  select 3, 'PUBLIC cannot run any of them, pawpi_app can',
         (select coalesce(string_agg(proname, ', '), 'none') from f
          where proacl is null or exists (select 1 from aclexplode(proacl) a where a.grantee = 0)
             or not has_function_privilege('pawpi_app', oid, 'execute')),
         case when (select count(*) from f
                    where proacl is null or exists (select 1 from aclexplode(proacl) a where a.grantee = 0)
                       or not has_function_privilege('pawpi_app', oid, 'execute')) = 0
               and (select count(*) from f) = 13 then 'PASS' else 'FAIL' end
  union all
  select 4, 'the link guard is on both tables',
         (select coalesce(string_agg(tgname::text, ', ' order by tgname::text), 'none') from pg_trigger
          where tgname in ('trg_clinic_patients_link_guard', 'trg_clinic_clients_link_guard')),
         case when (select count(*) from pg_trigger
                    where tgname in ('trg_clinic_patients_link_guard', 'trg_clinic_clients_link_guard')
                      and tgenabled = 'O') = 2 then 'PASS' else 'FAIL' end
  union all
  select 5, 'codes and links are unique, and a client has one live invitation',
         (select coalesce(string_agg(indexname::text, ', ' order by indexname::text), 'none') from pg_indexes
          where schemaname = 'public' and indexname like 'uq_clinic_owner_invites_%'),
         case when (select count(*) from pg_indexes where schemaname = 'public'
                      and indexname in ('uq_clinic_owner_invites_code', 'uq_clinic_owner_invites_token',
                                        'uq_clinic_owner_invites_live')
                      and indexdef like 'CREATE UNIQUE INDEX%') = 3 then 'PASS' else 'FAIL' end
  union all
  select 6, 'nothing is granted to anon, authenticated or PUBLIC on the tables',
         (select coalesce(string_agg(distinct grantee::text, ', '), 'none') from information_schema.role_table_grants
          where table_schema = 'public' and table_name in (select name from tabs)
            and grantee in ('anon', 'authenticated', 'PUBLIC')),
         case when (select count(*) from t where oid is not null) = 5
               and (select count(*) from information_schema.role_table_grants
                    where table_schema = 'public' and table_name in (select name from tabs)
                      and grantee in ('anon', 'authenticated', 'PUBLIC')) = 0 then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
