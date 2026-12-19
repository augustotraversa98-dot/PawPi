-- Verification for migration 0228 (composite log-history indexes for /api/health/log-history).
-- Run AFTER applying 0228. EVERY row reads PASS. Read-only (catalog queries only).
with expected(name) as (
  values ('idx_health_food_logs_pet_owner_logged_at'),
         ('idx_health_walk_logs_pet_owner_start_time'),
         ('idx_health_poo_logs_pet_owner_logged_at'),
         ('idx_health_pee_logs_pet_owner_logged_at'),
         ('idx_health_vomit_logs_pet_owner_logged_at'),
         ('idx_health_weight_logs_pet_owner_logged_at'),
         ('idx_health_mobility_logs_pet_owner_logged_at'),
         ('idx_health_general_checks_pet_owner_logged_at')
)
select 1 as ord,
       'all 8 composite log-history indexes exist' as check_name,
       coalesce((select string_agg(name, ', ') from expected
                 where name not in (select indexname from pg_indexes where schemaname = 'public')),
                '(all present)') as detail,
       case when not exists (
         select 1 from expected where name not in (select indexname from pg_indexes where schemaname = 'public')
       ) then 'PASS' else 'FAIL' end as status;
