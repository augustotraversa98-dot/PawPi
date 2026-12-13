-- Verification for migration 0214 (within one clinic, a pet is claimed by at most one patient).
-- Run AFTER applying 0214. EVERY row should read PASS. Read-only (catalog queries only).
with ix as (
  select i.indisunique, pg_get_indexdef(i.indexrelid) as def
  from pg_index i
  join pg_class ic on ic.oid = i.indexrelid and ic.relname = 'uq_clinic_patients_pet'
  join pg_class k on k.oid = i.indrelid and k.relname = 'clinic_patients'
  join pg_namespace n on n.oid = k.relnamespace and n.nspname = 'public'
),
old as (
  select 1 from pg_class ic
  join pg_namespace n on n.oid = ic.relnamespace and n.nspname = 'public'
  where ic.relname = 'idx_clinic_patients_pet'
),
rls as (
  select k.relrowsecurity, k.relforcerowsecurity,
         (select count(*) from pg_policy p where p.polrelid = k.oid) as policies
  from pg_class k
  join pg_namespace n on n.oid = k.relnamespace and n.nspname = 'public'
  where k.relname = 'clinic_patients'
),
checks as (
  select 1 as ord, 'the index exists' as check_name,
         (select coalesce(max(def), 'missing') from ix) as detail,
         case when (select count(*) from ix) = 1 then 'PASS' else 'FAIL' end as status
  union all
  select 2, 'it is UNIQUE, so the database refuses the second link rather than a route remembering to',
         (select coalesce(max(indisunique::text), 'missing') from ix),
         case when (select count(*) from ix where indisunique) = 1 then 'PASS' else 'FAIL' end
  union all
  select 3, 'it is scoped to the provider, so two clinics may each claim the same pet in their own file',
         (select coalesce(max(def), 'missing') from ix),
         case when (select count(*) from ix where def ilike '%(provider_id, pet_id)%') = 1 then 'PASS' else 'FAIL' end
  union all
  select 4, 'it is partial, so the unclaimed rows are not in it and never collide',
         (select coalesce(max(def), 'missing') from ix),
         case when (select count(*) from ix where def ilike '%WHERE %pet_id IS NOT NULL%') = 1 then 'PASS' else 'FAIL' end
  union all
  select 5, 'the non-unique index it replaces is gone',
         (select case when exists (select 1 from old) then 'idx_clinic_patients_pet still present' else 'dropped' end),
         case when not exists (select 1 from old) then 'PASS' else 'FAIL' end
  union all
  select 6, 'clinic_patients still ENABLEs + FORCEs RLS with at least one policy',
         (select coalesce(max(relrowsecurity::text || '/' || relforcerowsecurity::text || '/' || policies::text), 'missing') from rls),
         case when (select count(*) from rls where relrowsecurity and relforcerowsecurity and policies >= 1) = 1
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
