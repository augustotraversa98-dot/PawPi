-- 0234_care_ring_segment_indexes.sql
--
-- WHY (nightly enhancement run, speed lane, 2026-12-29): the health digest's slowest-routes window
-- shows GET /api/pets/:id/care-ring at a 4.88 s p95 — the single slowest user-facing route. It (and its
-- fallback deriveSegmentsOwnerScoped, care-ring/route.js) calls app_pet_ring_segments, whose care_done
-- and engaged_done EXISTS clauses filter health_wellness_logs, health_photo_checks, post_paws and
-- post_barks by (pet_id or user_id) + a tz-cast date, the exact shape 0228 already fixed for
-- /api/health/log-history on seven other tables. Those four tables only have single-column indexes on
-- the id column and the timestamp column (health_wellness_logs: 0008; health_photo_checks: 0008;
-- post_paws/post_barks: 0004/0013), so Postgres has to bitmap-AND two indexes per EXISTS instead of a
-- single ordered index scan — on the hot "is there a care/engagement row today" check this route runs
-- on every pet-page load.
--
-- WHAT: one composite index per table matching the exact filters app_pet_ring_segments (and the owner-
-- scoped fallback, which adds owner_user_id) use. Additive only (CREATE INDEX IF NOT EXISTS) — no RLS,
-- grant or data change, so it needs no hand-applied verify under CLAUDE.md rule 4. It still ships
-- supabase/verify_0234.sql because db-migrate.yml's plan step requires a verify script for every
-- migration it picks up, the same as 0228.

create index if not exists idx_health_wellness_logs_pet_owner_logged_at
  on health_wellness_logs (pet_id, owner_user_id, logged_at desc);

create index if not exists idx_health_photo_checks_pet_owner_created_at
  on health_photo_checks (pet_id, owner_user_id, created_at desc);

create index if not exists idx_post_paws_user_created_at
  on post_paws (user_id, created_at desc);

create index if not exists idx_post_barks_user_created_at
  on post_barks (user_id, created_at desc);
