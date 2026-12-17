-- Verification for migration 0222 (a clinic's history sent to an account). Run AFTER applying 0222.
-- EVERY row should read PASS. Read-only (catalog queries only).
with fns(name, args) as (
  values ('app_clinic_known_accounts', 1), ('app_clinic_client_accounts', 2), ('app_clinic_invite_to_account', 6),
         ('app_clinic_invite_recipient', 1), ('app_clinic_invite_key', 1), ('app_clinic_invite_preview', 1),
         ('app_clinic_invite_accept', 3), ('app_clinic_invite_opt_out', 1)
),
f as (
  select p.oid, p.proname, p.proacl, p.prosrc, array_to_string(p.proconfig, ',') as config
  from pg_proc p join fns on fns.name = p.proname and fns.args = p.pronargs
  where p.pronamespace = 'public'::regnamespace
),
checks as (
  select 1 as ord, 'an invitation can name the account it is for' as check_name,
         (select coalesce(string_agg(column_name::text, ', '), 'missing') from information_schema.columns
          where table_schema = 'public' and table_name = 'clinic_owner_invites' and column_name = 'target_user_id') as detail,
         case when exists (select 1 from pg_constraint where conname = 'clinic_owner_invites_channel_check' and convalidated
                             and pg_get_constraintdef(oid) like '%target_user_id%') then 'PASS' else 'FAIL' end as status
  union all
  select 2, 'the eight functions exist once, pin their search_path, and only pawpi_app can run them',
         (select coalesce(string_agg(proname::text, ', ' order by proname::text), 'none') from f),
         case when (select count(*) from f where config like '%search_path=%'
                      and has_function_privilege('pawpi_app', oid, 'execute') and proacl is not null
                      and not exists (select 1 from aclexplode(proacl) a where a.grantee = 0)) = 8
               and (select count(*) from pg_proc where pronamespace = 'public'::regnamespace
                      and proname in (select name from fns)) = 8 then 'PASS' else 'FAIL' end
  union all
  select 3, 'only the account it is for can accept it',
         (select count(*)::text from f where proname = 'app_clinic_invite_accept' and prosrc like '%wrong_account%'),
         case when exists (select 1 from f where proname = 'app_clinic_invite_accept' and prosrc like '%wrong_account%'
                             and prosrc like '%confirm_phone%') then 'PASS' else 'FAIL' end
  union all
  select 4, 'the notification type is allowed, and the earlier ones still are',
         (select count(*)::text from pg_constraint where conname = 'notifications_type_check'),
         case when exists (select 1 from pg_constraint where conname = 'notifications_type_check' and convalidated
                             and pg_get_constraintdef(oid) like '%clinic_history_offered%'
                             and pg_get_constraintdef(oid) like '%content_removed%'
                             and pg_get_constraintdef(oid) like '%record_import_ready%'
                             and pg_get_constraintdef(oid) like '%care_plan_answered%') then 'PASS' else 'FAIL' end
  union all
  select 5, 'the table still forces row level security',
         (select relname::text from pg_class where oid = 'public.clinic_owner_invites'::regclass),
         case when (select relrowsecurity and relforcerowsecurity from pg_class
                    where oid = 'public.clinic_owner_invites'::regclass) then 'PASS' else 'FAIL' end
)
select check_name, detail, status from checks order by ord;
