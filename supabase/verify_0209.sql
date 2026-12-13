-- Verification for migration 0209 (vet prescriptions ready for SENASA's SIGTRAZAVET electronic prescription).
-- Read-only. Run in the Supabase SQL editor AFTER applying 0209. EVERY row should read PASS.
-- Safe to run before 0209 too: the rows then read FAIL, never error.
with checks as (
  select 1 as ord, 'prescriptions RVE columns exist' as check_name,
         count(*)::text || ' / 17' as detail,
         case when count(*) = 17 then 'PASS' else 'FAIL' end as status
  from information_schema.columns
  where table_schema = 'public' and table_name = 'prescriptions'
    and column_name in ('rx_uid', 'rve_type', 'valid_until', 'diagnosis', 'product_senasa_reg', 'product_gtin',
                        'product_lot', 'product_presentation', 'active_ingredient', 'owner_doc_type', 'owner_doc_number',
                        'prescriber_license_number', 'prescriber_license_jurisdiction', 'prescriber_cuit', 'renspa',
                        'animal_count', 'withdrawal_period')

  union all
  select 2, 'every prescription has a unique rx_uid',
         (select count(*) from prescriptions where rx_uid is null)::text || ' without',
         case when (select count(*) from prescriptions where rx_uid is null) = 0
               and exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'uq_prescriptions_rx_uid')
              then 'PASS' else 'FAIL' end

  union all
  select 3, 'prescriptions RVE checks',
         coalesce(string_agg(c.conname, ', ' order by c.conname), 'missing'),
         case when count(*) = 6 then 'PASS' else 'FAIL' end
  from pg_constraint c join pg_class t on t.oid = c.conrelid
  where t.relname = 'prescriptions'
    and c.conname in ('prescriptions_rve_type_check', 'prescriptions_owner_doc_type_check',
                      'prescriptions_product_gtin_check', 'prescriptions_prescriber_cuit_check',
                      'prescriptions_animal_count_check', 'prescriptions_rve_text_len')

  union all
  select 4, 'prescriptions still has NO update/delete policy (append-only, 0053)',
         count(*)::text || ' found',
         case when count(*) = 0 then 'PASS' else 'FAIL' end
  from pg_policies where schemaname = 'public' and tablename = 'prescriptions' and cmd in ('UPDATE', 'DELETE', 'ALL')

  union all
  select 5, 'prescription_registry_submissions ENABLE + FORCE row level security',
         count(*)::text || ' / 1',
         case when count(*) = 1 then 'PASS' else 'FAIL' end
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'prescription_registry_submissions'
    and c.relrowsecurity and c.relforcerowsecurity

  union all
  select 6, 'prescription_registry_submissions policies (owner read, provider read/insert/update, no delete)',
         coalesce(string_agg(policyname || ':' || cmd, ', ' order by policyname), 'missing'),
         case when count(*) = 4 and count(*) filter (where cmd in ('DELETE', 'ALL')) = 0 then 'PASS' else 'FAIL' end
  from pg_policies where schemaname = 'public' and tablename = 'prescription_registry_submissions'

  union all
  select 7, 'no anon / authenticated grant on prescription_registry_submissions',
         count(*)::text || ' exposed',
         case when count(*) = 0 then 'PASS' else 'FAIL' end
  from (values ('anon'), ('authenticated')) r(role)
  where exists (select 1 from pg_roles where rolname = r.role)
    and exists (select 1 from pg_class where relname = 'prescription_registry_submissions')
    and has_table_privilege(r.role, to_regclass('public.prescription_registry_submissions'), 'select,insert,update,delete')

  union all
  select 8, 'pawpi_app can read and write prescription_registry_submissions',
         case when exists (select 1 from pg_class where relname = 'prescription_registry_submissions')
                   and has_table_privilege('pawpi_app', to_regclass('public.prescription_registry_submissions'), 'select')
                   and has_table_privilege('pawpi_app', to_regclass('public.prescription_registry_submissions'), 'insert')
                   and has_table_privilege('pawpi_app', to_regclass('public.prescription_registry_submissions'), 'update')
              then 'yes' else 'no' end,
         case when exists (select 1 from pg_class where relname = 'prescription_registry_submissions')
                   and has_table_privilege('pawpi_app', to_regclass('public.prescription_registry_submissions'), 'select')
                   and has_table_privilege('pawpi_app', to_regclass('public.prescription_registry_submissions'), 'insert')
                   and has_table_privilege('pawpi_app', to_regclass('public.prescription_registry_submissions'), 'update')
              then 'PASS' else 'FAIL' end
)
select check_name, detail, status from checks order by ord;
