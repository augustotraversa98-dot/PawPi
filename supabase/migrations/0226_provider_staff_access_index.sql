-- 0226_provider_staff_access_index.sql
--
-- WHY (nightly bottlenecks-and-cost lane, 2026-12-18): the health digest's slowest-routes
-- window shows /api/providers/:id/pets/:id/record at a 4.88 s p95 — the record route itself
-- is well-parallelized and its own tables are indexed, but every call to it (and to
-- findSectionGrant, in careAccess.js) first runs
--   SELECT id FROM provider_staff
--   WHERE provider_id = $1 AND user_profile_id = $2 AND status = 'active'
-- This is the FIRST query of the hottest provider→pet-data gate (assertCareAccess) and is
-- also the join predicate in findSectionGrant's JOIN provider_staff. provider_staff only had
-- single-column indexes on provider_id and user_profile_id (0014), so Postgres has to bitmap-AND
-- two indexes (or scan) instead of a single index lookup — a cost that grows with the number of
-- staff rows per provider as PawPi's provider base grows.
--
-- WHAT: one composite index matching the exact WHERE clause, so the lookup is a single index
-- scan. Additive only (CREATE INDEX IF NOT EXISTS) — no RLS, grant, or data change, so no
-- supabase/verify_NNNN.sql is needed (CLAUDE.md migration rule 4 only requires one for
-- role/grant/RLS/auth/storage changes or a REVOKE).

create index if not exists idx_provider_staff_provider_user_status
  on provider_staff (provider_id, user_profile_id, status);
