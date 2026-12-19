-- 0228_health_log_history_index.sql
--
-- WHY (health sweep, 2026-12-19): the health digest's slowest-routes window shows
-- /api/health/log-history (Registrar > Historial) at a 4.79 s p95. Its 8 queries
-- (logHistoryEntries.js) all share the shape
--   SELECT * FROM health_<type>_logs
--   WHERE pet_id = $1 AND owner_user_id = $2 AND logged_at >= $3
--   ORDER BY logged_at DESC LIMIT 200
-- (health_walk_logs uses start_time in place of logged_at.) Each of the 8 tables only
-- has single-column indexes on pet_id, owner_user_id and logged_at/start_time (per-column,
-- from earlier migrations), so Postgres has to bitmap-AND two indexes and then sort, instead
-- of a single ordered index scan that already matches the ORDER BY.
--
-- WHAT: one composite index per table matching the exact WHERE + ORDER BY, so the lookup is a
-- single index scan with no extra sort. Additive only (CREATE INDEX IF NOT EXISTS) — no RLS,
-- grant, or data change, so no supabase/verify_NNNN.sql is needed (CLAUDE.md migration rule 4
-- only requires one for role/grant/RLS/auth/storage changes or a REVOKE).

create index if not exists idx_health_food_logs_pet_owner_logged_at
  on health_food_logs (pet_id, owner_user_id, logged_at desc);

create index if not exists idx_health_walk_logs_pet_owner_start_time
  on health_walk_logs (pet_id, owner_user_id, start_time desc);

create index if not exists idx_health_poo_logs_pet_owner_logged_at
  on health_poo_logs (pet_id, owner_user_id, logged_at desc);

create index if not exists idx_health_pee_logs_pet_owner_logged_at
  on health_pee_logs (pet_id, owner_user_id, logged_at desc);

create index if not exists idx_health_vomit_logs_pet_owner_logged_at
  on health_vomit_logs (pet_id, owner_user_id, logged_at desc);

create index if not exists idx_health_weight_logs_pet_owner_logged_at
  on health_weight_logs (pet_id, owner_user_id, logged_at desc);

create index if not exists idx_health_mobility_logs_pet_owner_logged_at
  on health_mobility_logs (pet_id, owner_user_id, logged_at desc);

create index if not exists idx_health_general_checks_pet_owner_logged_at
  on health_general_checks (pet_id, owner_user_id, logged_at desc);
