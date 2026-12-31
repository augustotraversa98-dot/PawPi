-- Verification for migration 0235 (clinic_import_rows.clinic_client_id supporting index for
-- GET /api/providers/:id/clinic/invites). Run AFTER applying 0235. EVERY row reads PASS. Read-only
-- (catalog queries only).
select 1 as ord,
       'idx_clinic_import_rows_client exists' as check_name,
       coalesce((select indexname from pg_indexes
                 where schemaname = 'public' and indexname = 'idx_clinic_import_rows_client'),
                '(missing)') as detail,
       case when exists (
         select 1 from pg_indexes
         where schemaname = 'public' and indexname = 'idx_clinic_import_rows_client'
       ) then 'PASS' else 'FAIL' end as status;
