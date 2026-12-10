-- 0179 — faster provider discovery: cheaper RLS on provider_locations + provider_capabilities.
--
-- WHY (nightly speed lane, 2026-12-08): the Services / "find a provider" list
-- (/api/services/discover and /api/providers/discover) is the slowest app query in
-- pg_stat_statements. Its plan is cheap (a merge join + one primary-location lookup per
-- provider), but every provider_locations and provider_capabilities row it touches pays the
-- RLS check, and that check ran TWO SECURITY DEFINER function calls per row before reaching
-- the cheap "is the provider published?" test:
--   • the FOR ALL `*_admin_all` policy also applies to SELECT, and permissive policies are
--     OR-ed in name order, so app_is_provider_admin(provider_id) ran first on every row;
--   • the `*_read` policy then called app_is_active_staff_of(provider_id) before its
--     EXISTS(published provider) arm.
-- DEFINER functions with a pinned search_path cannot be inlined, so each call is a full
-- function invocation (and a provider_staff probe). Thousands of rows per request → most of
-- the request time.
--
-- WHAT: the same access, re-expressed so the common case costs no function call.
--   1. `*_admin_all` (FOR ALL) is split into INSERT / UPDATE / DELETE policies with the exact
--      same predicate. Writes are gated exactly as before; SELECT no longer evaluates it.
--   2. `*_read` checks the published provider FIRST, then active staff. Postgres evaluates
--      OR arms left to right and stops at the first true one, so a published provider's
--      rows never call the DEFINER helper.
--
-- WHO SEES WHAT (unchanged): SELECT = rows of a published provider, OR any row for active
-- staff of the provider. An owner|admin is always active staff (app_is_provider_admin
-- requires status='active' AND role in owner/admin, a strict subset of
-- app_is_active_staff_of), so dropping the admin arm from SELECT hides nothing from anyone.
-- Writes = owner|admin only, as before (USING + WITH CHECK where the command has them).
-- No new function, no grant change, no data change. Idempotent (drop policy if exists).
-- Verify with supabase/verify_0179.sql (every row PASS).

-- ─────────────────────────────────────────────────────────────────────────────
-- provider_locations
drop policy if exists provider_locations_admin_all on provider_locations;
drop policy if exists provider_locations_admin_insert on provider_locations;
drop policy if exists provider_locations_admin_update on provider_locations;
drop policy if exists provider_locations_admin_delete on provider_locations;

create policy provider_locations_admin_insert on provider_locations
  for insert
  with check (app_is_provider_admin(provider_id));

create policy provider_locations_admin_update on provider_locations
  for update
  using (app_is_provider_admin(provider_id))
  with check (app_is_provider_admin(provider_id));

create policy provider_locations_admin_delete on provider_locations
  for delete
  using (app_is_provider_admin(provider_id));

drop policy if exists provider_locations_read on provider_locations;
create policy provider_locations_read on provider_locations
  for select
  using (
    exists (
      select 1 from providers p
      where p.id = provider_id and p.status = 'published'
    )
    or app_is_active_staff_of(provider_id)
  );

-- ─────────────────────────────────────────────────────────────────────────────
-- provider_capabilities
drop policy if exists provider_capabilities_admin_all on provider_capabilities;
drop policy if exists provider_capabilities_admin_insert on provider_capabilities;
drop policy if exists provider_capabilities_admin_update on provider_capabilities;
drop policy if exists provider_capabilities_admin_delete on provider_capabilities;

create policy provider_capabilities_admin_insert on provider_capabilities
  for insert
  with check (app_is_provider_admin(provider_id));

create policy provider_capabilities_admin_update on provider_capabilities
  for update
  using (app_is_provider_admin(provider_id))
  with check (app_is_provider_admin(provider_id));

create policy provider_capabilities_admin_delete on provider_capabilities
  for delete
  using (app_is_provider_admin(provider_id));

drop policy if exists provider_capabilities_read on provider_capabilities;
create policy provider_capabilities_read on provider_capabilities
  for select
  using (
    exists (
      select 1 from providers p
      where p.id = provider_id and p.status = 'published'
    )
    or app_is_active_staff_of(provider_id)
  );
