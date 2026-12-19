-- Verification for migration 0229 (reproductive_cycles vet-sharing section). Run in the Supabase SQL
-- editor AFTER applying 0229. EVERY row should read PASS (3 rows). Read-only (catalog queries only).
with
pol as (
  select tablename, policyname, cmd, coalesce(qual, '') as qual
  from pg_policies
  where schemaname = 'public'
),
con as (
  select convalidated, pg_get_constraintdef(oid) as def
  from pg_constraint
  where conrelid = 'public.care_access_grants'::regclass
    and conname = 'care_access_grants_sections_check'
),
checks (ord, check_name, detail, status) as (
  select 1, 'care_access_grants_sections_check allows reproductive_cycles alongside the other sections',
         coalesce((select 'validated=' || convalidated::text || ' ' || def from con), '(missing)'),
         case when exists (
                select 1 from con
                where convalidated
                  and def like '%sections <@ ARRAY[%''reproductive_cycles''::text]%'
              )
              then 'PASS' else 'FAIL' end

  union all
  select 2, 'pet_reproductive_cycles has exactly one provider SELECT policy, gated on the reproductive_cycles section',
         coalesce((select qual from pol where tablename = 'pet_reproductive_cycles'
                   and policyname = 'pet_reproductive_cycles_provider_section_read'), '(missing)'),
         case when (select count(*) from pol where tablename = 'pet_reproductive_cycles' and cmd in ('SELECT', 'ALL')
                       and policyname = 'pet_reproductive_cycles_provider_section_read') = 1
                and exists (select 1 from pol
                            where tablename = 'pet_reproductive_cycles'
                              and policyname = 'pet_reproductive_cycles_provider_section_read'
                              and qual like '%app_provider_has_section(pet_id, ''reproductive_cycles''::text)%')
              then 'PASS' else 'FAIL' end

  union all
  select 3, 'pet_reproductive_cycle_notes has exactly one provider SELECT policy, gated on the reproductive_cycles section',
         coalesce((select qual from pol where tablename = 'pet_reproductive_cycle_notes'
                   and policyname = 'pet_reproductive_cycle_notes_provider_section_read'), '(missing)'),
         case when (select count(*) from pol where tablename = 'pet_reproductive_cycle_notes' and cmd in ('SELECT', 'ALL')
                       and policyname = 'pet_reproductive_cycle_notes_provider_section_read') = 1
                and exists (select 1 from pol
                            where tablename = 'pet_reproductive_cycle_notes'
                              and policyname = 'pet_reproductive_cycle_notes_provider_section_read'
                              and qual like '%app_provider_has_section(pet_id, ''reproductive_cycles''::text)%')
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
