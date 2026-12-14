-- Verification for migration 0216 (imported appointments, conditions and allergies). Run AFTER applying 0216.
-- EVERY row should read PASS. Read-only (catalog queries only).
with t as (
  select k.oid, k.relname, k.relrowsecurity and k.relforcerowsecurity as forced,
         (select count(*) from pg_policy p where p.polrelid = k.oid) as policies
  from pg_class k join pg_namespace n on n.oid = k.relnamespace and n.nspname = 'public'
  where k.relname in ('clinic_appointments', 'clinic_patient_alerts')
),
cols as (
  select table_name || '.' || column_name as c from information_schema.columns
  where table_schema = 'public' and (table_name, column_name) in (
    ('clinic_clients', 'external_ref'), ('clinic_patients', 'external_ref'), ('clinic_import_rows', 'clinic_appointment_id'),
    ('clinic_visits', 'internal_notes'), ('clinic_treatments', 'internal_notes'), ('clinic_patients', 'is_deceased'),
    ('clinic_patients', 'deceased_note'))
),
cons as (
  select c.conname::text as conname, pg_get_constraintdef(c.oid) as def from pg_constraint c
  where c.conname in ('clinic_record_copies_source_check', 'clinic_record_copies_target_check')
),
fn as (
  select p.oid, p.prosecdef, p.proconfig, pg_get_functiondef(p.oid) as def
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
  where p.proname = 'app_clinic_linked_history'
),
outside as (
  select g.table_name::text as table_name from information_schema.role_table_grants g
  where g.table_schema = 'public' and g.table_name in ('clinic_appointments', 'clinic_patient_alerts')
    and g.grantee in ('anon', 'authenticated', 'PUBLIC')
),
checks as (
  select 1 as ord, 'both tables exist with RLS enabled, forced and a policy' as check_name,
         (select coalesce(string_agg(relname::text, ', '), 'missing') from t where forced and policies >= 1) as detail,
         case when (select count(*) from t where forced and policies >= 1) = 2 then 'PASS' else 'FAIL' end as status
  union all
  select 2, 'the new columns exist (old numbers, private notes, deceased, the row''s appointment)',
         (select coalesce(string_agg(c, ', '), 'missing') from cols),
         case when (select count(*) from cols) = 7 then 'PASS' else 'FAIL' end
  union all
  select 3, 'the owner''s copies accept conditions and allergies',
         (select count(*)::text from cons where def like '%alert%' or def like '%pet_allergies%'),
         case when (select count(*) from cons where (conname like '%source%' and def like '%alert%')
                       or (conname like '%target%' and def like '%pet_conditions%' and def like '%pet_allergies%')) = 2
              then 'PASS' else 'FAIL' end
  union all
  select 4, 'the history function returns the alerts, never the internal notes, as DEFINER with a pinned search_path',
         (select coalesce(max(proconfig::text), 'missing') from fn),
         case when (select count(*) from fn where prosecdef and def like '%clinic_patient_alerts%'
                       and def not like '%internal_notes%' and proconfig::text like '%search_path=public, pg_temp%') = 1
              then 'PASS' else 'FAIL' end
  union all
  select 5, 'pawpi_app may call it, and PUBLIC may not',
         (select coalesce(max(has_function_privilege('pawpi_app', oid, 'execute')::text), 'missing') from fn),
         case when (select count(*) from fn where has_function_privilege('pawpi_app', oid, 'execute')
                       and not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                                       where p.oid = fn.oid and a.grantee = 0)) = 1
              then 'PASS' else 'FAIL' end
  union all
  select 6, 'nothing is granted to anon, authenticated or PUBLIC',
         (select coalesce(string_agg(table_name, ', '), 'none') from outside),
         case when not exists (select 1 from outside) then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
