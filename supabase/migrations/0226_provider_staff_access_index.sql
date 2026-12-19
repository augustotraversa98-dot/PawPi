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
-- scan. Additive only (CREATE INDEX IF NOT EXISTS) — no RLS, grant, or data change, so it needs
-- no hand-applied verify under CLAUDE.md rule 4. It still ships supabase/verify_0226.sql because
-- this migration auto-applies through .github/workflows/db-migrate.yml, whose own plan step
-- (scripts/db/migrate-plan.mjs) requires a verify script for every migration it picks up,
-- regardless of CLAUDE.md rule 4 — that's how it tells "already applied" from "needs applying".

create index if not exists idx_provider_staff_provider_user_status
  on provider_staff (provider_id, user_profile_id, status);
