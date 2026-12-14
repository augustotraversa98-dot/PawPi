-- Verification for migration 0213 (a claimed clinic patient must not block a pet or an account deletion).
-- Run AFTER applying 0213. EVERY row should read PASS. Read-only (catalog queries only).
with con as (
  select pg_get_constraintdef(c.oid) as def
  from pg_constraint c
  join pg_class k on k.oid = c.conrelid and k.relname = 'clinic_patients'
  join pg_namespace n on n.oid = k.relnamespace and n.nspname = 'public'
  where c.conname = 'clinic_patients_claim_check'
),
fk as (
  select c.confdeltype
  from pg_constraint c
  join pg_class k on k.oid = c.conrelid and k.relname = 'clinic_patients'
  join pg_namespace n on n.oid = k.relnamespace and n.nspname = 'public'
  join pg_attribute a on a.attrelid = k.oid and a.attnum = c.conkey[1] and a.attname = 'pet_id'
  where c.contype = 'f' and array_length(c.conkey, 1) = 1
),
rls as (
  select k.relrowsecurity, k.relforcerowsecurity,
         (select count(*) from pg_policy p where p.polrelid = k.oid) as policies
  from pg_class k
  join pg_namespace n on n.oid = k.relnamespace and n.nspname = 'public'
  where k.relname = 'clinic_patients'
),
checks as (
  select 1 as ord, 'the claim check still exists' as check_name,
         (select coalesce(max(def), 'missing') from con) as detail,
         case when (select count(*) from con) = 1 then 'PASS' else 'FAIL' end as status
  union all
  select 2, 'it no longer demands a pet_id for a claimed row (that is what blocked the delete)',
         (select coalesce(max(def), 'missing') from con),
         case when (select count(*) from con where def ilike '%(pet_id IS NULL) OR%') = 1 then 'PASS' else 'FAIL' end
  union all
  select 3, 'it still refuses a pet_id without a claimed_at',
         (select coalesce(max(def), 'missing') from con),
         case when (select count(*) from con where def ilike '%claimed_at IS NOT NULL%') = 1 then 'PASS' else 'FAIL' end
  union all
  select 4, 'pet_id is still ON DELETE SET NULL, so the owner''s delete succeeds and the link is dropped',
         (select coalesce(max(confdeltype::text), 'missing') from fk),
         case when (select count(*) from fk where confdeltype = 'n') = 1 then 'PASS' else 'FAIL' end
  union all
  select 5, 'clinic_patients still ENABLEs + FORCEs RLS with at least one policy',
         (select coalesce(max(relrowsecurity::text || '/' || relforcerowsecurity::text || '/' || policies::text), 'missing') from rls),
         case when (select count(*) from rls where relrowsecurity and relforcerowsecurity and policies >= 1) = 1
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
