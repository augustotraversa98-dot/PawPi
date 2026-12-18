-- Verification for migration 0225 (clinic_patient_reminders). Run AFTER applying 0225.
-- EVERY row should read PASS. Read-only (catalog queries only).
with checks as (
  select 1 as ord, 'the table is there with RLS enabled AND forced' as check_name,
         (select coalesce(string_agg(relname || ': rls=' || relrowsecurity || ' forced=' || relforcerowsecurity, ', '), 'missing')
          from pg_class where relname = 'clinic_patient_reminders' and relnamespace = 'public'::regnamespace) as detail,
         case when exists (select 1 from pg_class where relname = 'clinic_patient_reminders'
                             and relnamespace = 'public'::regnamespace
                             and relrowsecurity and relforcerowsecurity) then 'PASS' else 'FAIL' end as status
  union all
  select 2, 'only that clinic''s active staff can read or write it, one policy covering all of it',
         (select coalesce(string_agg(policyname || ' (' || cmd || ')', ', ' order by policyname), 'none')
          from pg_policies where schemaname = 'public' and tablename = 'clinic_patient_reminders'),
         case when (select count(*) from pg_policies where schemaname = 'public' and tablename = 'clinic_patient_reminders') = 1
               and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'clinic_patient_reminders'
                             and cmd = 'ALL' and qual like '%app_is_active_staff_of%'
                             and with_check like '%app_is_active_staff_of%') then 'PASS' else 'FAIL' end
  union all
  select 3, 'no grant of the table to anon, authenticated or PUBLIC',
         (select coalesce(string_agg(grantee || ':' || privilege_type, ', '), 'none')
          from information_schema.role_table_grants
          where table_schema = 'public' and table_name = 'clinic_patient_reminders'
            and grantee in ('anon', 'authenticated', 'PUBLIC')),
         case when not exists (select 1 from information_schema.role_table_grants
                                 where table_schema = 'public' and table_name = 'clinic_patient_reminders'
                                   and grantee in ('anon', 'authenticated', 'PUBLIC')) then 'PASS' else 'FAIL' end
  union all
  select 4, 'the kind column only accepts the clinic''s treatment kinds',
         (select pg_get_constraintdef(oid) from pg_constraint where conname = 'clinic_patient_reminders_kind_check'),
         case when (select pg_get_constraintdef(oid) from pg_constraint where conname = 'clinic_patient_reminders_kind_check')
                     like '%vaccine%deworming%medication%other%' then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
