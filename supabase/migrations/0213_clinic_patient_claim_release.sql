-- 0213_clinic_patient_claim_release.sql
-- HUMAN-APPLIED through the approval-gated "DB migration" workflow. Verify: supabase/verify_0213.sql (every row PASS).
-- Apply AFTER 0210_clinic_file.sql.
--
-- WHY. 0210 said a clinic patient is claimed EXACTLY when it points at a pet:
--
--     constraint clinic_patients_claim_check check ((pet_id is null) = (claimed_at is null))
--
-- and pet_id is `references pets(id) on delete set null`. Those two cannot both hold. The moment an owner deletes
-- their pet — or their whole PawPi account, which deletes the pet — Postgres tries to set pet_id to NULL on the
-- claimed row, the check refuses, and the DELETE fails. Reproduced on real Postgres: `delete from pets` where a
-- claimed clinic_patients row exists raises
--   new row for relation "clinic_patients" violates check constraint "clinic_patients_claim_check".
--
-- So as the schema stands, an owner who claimed their pet could never delete that pet or close their account. Apple
-- requires account deletion to work, so this has to be right before claiming ships. Nobody is affected today: the
-- claim flow does not exist yet and no row has ever been claimed.
--
-- WHAT. One constraint, relaxed in one direction:
--
--     check (pet_id is null or claimed_at is not null)
--
-- A pet_id still requires a claimed_at — a row cannot point at someone's pet without being claimed. But claimed_at
-- may now stand alone, and that state has a plain meaning:
--
--     claimed_at set, pet_id NULL  =  this animal WAS claimed by an owner, and that pet no longer exists in PawPi.
--
-- which is exactly the two-copies model the clinic file is built on (Tats, 2026-12-13): the clinic keeps its own
-- copy of what it recorded, the owner's copy is theirs and leaves with them, and the LINK between the two is the
-- only thing that is removed. The clinic's file is not deleted when an owner leaves — the clinic may be legally
-- required to keep it — and the owner is never blocked from leaving.
--
-- Two things that depend on this reading and stay correct:
--   • The import undo treats `claimed_at is not null` as "this animal belongs to an owner now, keep it". A pet that
--     was claimed and then deleted is still the owner's decision, so it is still kept. No change needed there.
--   • Nothing reads pet_id expecting it to be non-null on a claimed row (the claim flow is not written yet); when it
--     is, "claimed but no pet" is the state it must handle.
--
-- RLS: nothing to do. clinic_patients already ENABLEs + FORCEs row level security with one active-staff policy
-- (0210); a constraint change does not touch it. No new table, no function, no grant.

alter table clinic_patients drop constraint if exists clinic_patients_claim_check;

alter table clinic_patients add constraint clinic_patients_claim_check
  check (pet_id is null or claimed_at is not null);

comment on column clinic_patients.claimed_at is
  'When an owner claimed this patient. Set with pet_id on claiming; pet_id goes NULL if that pet is later deleted, '
  'and claimed_at STAYS — the clinic keeps its own copy, the owner''s copy left with them.';
