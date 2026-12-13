-- 0214_clinic_patient_one_pet.sql
-- HUMAN-APPLIED through the approval-gated "DB migration" workflow. Verify: supabase/verify_0214.sql (every row PASS).
-- Apply AFTER 0210_clinic_file.sql and 0213_clinic_patient_claim_release.sql.
--
-- WHY. Claiming is not built yet (Tats, 2026-12-13: "find ways on how data could get mixed up before it happens"), and
-- this is the cheap moment to make the DATABASE refuse the shape that would mix two animals' histories together.
-- Checked as pawpi_app on real Postgres: today a clinic could point TWO of its patients at ONE pet. Nothing in the
-- app does that — there is no screen that sets pet_id at all — but nothing stops it either, so a bug in the claim
-- flow would merge two medical histories onto one animal, and no one would notice until an owner read a record of an
-- animal that is not theirs.
--
-- WHAT. One partial unique index: within one clinic, a pet is the claimed counterpart of AT MOST ONE patient.
--
--   • Scoped to the provider on purpose: two different clinics each hold their own file for the same dog, and both
--     may be claimed by the same owner. That is the two-copies model working, not a clash.
--   • Partial (`where pet_id is not null`), so the unclaimed rows — nearly all of them — are not in the index and do
--     not collide with each other.
--   • A UNIQUE index, so it is the database refusing it, not a route remembering to check.
--
-- It also replaces idx_clinic_patients_pet from 0210, which indexed the same column without being unique: the unique
-- index serves every lookup that one did, so the old one is dropped rather than left to be maintained for nothing.
--
-- WHAT IS NOT HERE. Blocking every OTHER wrong write to pet_id — re-pointing a claimed row at a different owner's
-- pet, or a clinic linking a patient to a pet whose owner never accepted anything — needs a trigger that permits the
-- one function allowed to do it. That function is the claim redeem path, which does not exist yet (the pattern to
-- follow is app_redeem_pet_invite in 0143: SECURITY DEFINER, keyed on current_app_user_id(), FOR UPDATE on the code).
-- Writing the lock before the door is how a trigger ends up with an exception wide enough to be useless, so it ships
-- WITH the claim flow, in the same migration as the function it has to allow. This index is the part that is right
-- whatever that flow turns out to look like.
--
-- RLS: nothing to do. clinic_patients already ENABLEs + FORCEs row level security with one active-staff policy
-- (0210); an index does not touch it. No new table, no function, no grant.

create unique index if not exists uq_clinic_patients_pet
  on clinic_patients (provider_id, pet_id)
  where pet_id is not null;

drop index if exists idx_clinic_patients_pet;

comment on index uq_clinic_patients_pet is
  'Within one clinic, a PawPi pet is the claimed counterpart of at most one patient — so a bug in the claim flow '
  'cannot merge two animals'' histories onto one pet. Another clinic may claim the same pet in its own file.';
