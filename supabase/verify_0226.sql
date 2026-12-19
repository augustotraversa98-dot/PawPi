-- Verification for migration 0226 (provider_staff composite index for assertCareAccess / findSectionGrant).
-- Run AFTER applying 0226. EVERY row reads PASS. Read-only (catalog queries only).
select 1 as ord,
       'idx_provider_staff_provider_user_status exists' as check_name,
       coalesce((select indexdef from pg_indexes
                 where schemaname = 'public' and indexname = 'idx_provider_staff_provider_user_status'),
                '(missing)') as detail,
       case when exists (
         select 1 from pg_indexes
         where schemaname = 'public' and indexname = 'idx_provider_staff_provider_user_status'
       ) then 'PASS' else 'FAIL' end as status;
