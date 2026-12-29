-- Verification for migration 0234 (composite care-ring segment indexes for GET /api/pets/:id/care-ring).
-- Run AFTER applying 0234. EVERY row reads PASS. Read-only (catalog queries only).
with expected(name) as (
  values ('idx_health_wellness_logs_pet_owner_logged_at'),
         ('idx_health_photo_checks_pet_owner_created_at'),
         ('idx_post_paws_user_created_at'),
         ('idx_post_barks_user_created_at')
)
select 1 as ord,
       'all 4 composite care-ring segment indexes exist' as check_name,
       coalesce((select string_agg(name, ', ') from expected
                 where name not in (select indexname from pg_indexes where schemaname = 'public')),
                '(all present)') as detail,
       case when not exists (
         select 1 from expected where name not in (select indexname from pg_indexes where schemaname = 'public')
       ) then 'PASS' else 'FAIL' end as status;
