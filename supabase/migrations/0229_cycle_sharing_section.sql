-- 0229_cycle_sharing_section.sql
--
-- Adds "reproductive_cycles" as a section an owner can share through the existing vet-record-by-section
-- model (0147, docs/vet-sharing-design.md), so a vet with that section granted can read a pet's heat-cycle
-- history (phase 1: #1346, phase 2: project thread "estrus/heat-cycle tracking") in PawPi Negocios.
-- View only, same as the other section-gated tables — no provider write policy, no vet-authored notes yet
-- (0227's own comment already flagged this as the follow-up).
--
-- ADDITIVE and IDEMPOTENT: existing grants (section lists without 'reproductive_cycles') are unaffected,
-- and the server deployed before this migration keeps working with it — RLS just denies provider reads of
-- cycles until both this migration and the matching app code (careAccess.js RECORD_SECTIONS) are live.
-- HAND-APPLIED (widens a CHECK constraint + adds RLS policies); run supabase/verify_0229.sql after
-- applying (every row PASS).

-- ── 1. widen the sections a grant may carry ──────────────────────────────────────────────────────────────
alter table care_access_grants drop constraint if exists care_access_grants_sections_check;
alter table care_access_grants add constraint care_access_grants_sections_check
  check (
    case
      when sections is null then array_position(scopes, 'record_sections') is null
      else scopes = array['record_sections']::text[]
        and status <> 'pending'
        and cardinality(sections) > 0
        and array_position(sections, null) is null
        and sections <@ array['profile','emergency_contact','insurance','vet_notes','vaccines','files','photos','lab_results','reproductive_cycles']::text[]
    end
  );

-- ── 2. reading the shared cycles, same pattern as 0147 §4 (app_provider_has_section already exists) ────────
drop policy if exists pet_reproductive_cycles_provider_section_read on pet_reproductive_cycles;
create policy pet_reproductive_cycles_provider_section_read on pet_reproductive_cycles
  for select
  using (app_provider_has_section(pet_id, 'reproductive_cycles'));

drop policy if exists pet_reproductive_cycle_notes_provider_section_read on pet_reproductive_cycle_notes;
create policy pet_reproductive_cycle_notes_provider_section_read on pet_reproductive_cycle_notes
  for select
  using (app_provider_has_section(pet_id, 'reproductive_cycles'));
