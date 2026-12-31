-- 0235_clinic_import_rows_client_index.sql
--
-- WHY (health sweep, 2026-12-31): the 6h digest shows GET /api/providers/:id/clinic/invites at a 2.42 s
-- p95 — essentially unchanged from before #1407 parallelized its two top-level reads. Its per-client
-- `check_pets` subquery (route.js) runs
--   EXISTS (SELECT 1 FROM clinic_import_rows r WHERE r.clinic_client_id = c.id AND r.issues @> '...')
-- once for every client row the page returns, but clinic_import_rows.clinic_client_id (0212) has no
-- covering index — only (import_id, row_number), (import_id, status) and (provider_id) exist — so each
-- check is a sequential scan of the clinic's whole import-rows table (this is also exactly the
-- unindexed_foreign_keys gap the Supabase performance advisor reports for this column).
--
-- WHAT: one supporting index matching the EXISTS filter. Additive only (CREATE INDEX IF NOT EXISTS) —
-- no RLS, grant or data change, so it needs no hand-applied verify under CLAUDE.md rule 4. It still
-- ships supabase/verify_0235.sql because db-migrate.yml's plan step requires a verify script for every
-- migration it picks up, the same as 0228/0234.

create index if not exists idx_clinic_import_rows_client
  on clinic_import_rows (clinic_client_id)
  where clinic_client_id is not null;
