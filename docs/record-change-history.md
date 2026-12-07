# Clinical history: editing in place and who changed what

Status: 2026-12-07. Migration 0176 (`supabase/migrations/0176_record_change_history.sql`), applied by hand after the
merge; then `supabase/verify_0176.sql` (every row PASS).

## What the owner sees

- **Edit in place.** Allergies, conditions, surgeries, lab results and the owner's (or family's) own notes have a
  pencil in the Vet record. It opens the same form, filled in, and saves the change. Before, the only way to fix a
  typo was to delete the entry and add it again, which lost who added it and when.
- **"Edited by".** Under "Added by …" each entry says who edited it last and when.
- **Change history.** A link at the top of the Medical history opens the list of every add, edit and removal for the
  pet, newest first: who (you, a family member's name, a clinic, someone with a shared link, or "Former member"), what
  (the kind of entry and its name) and which details changed. It never shows the old or new values.

## Who can do what

| | Owner | Family | Caregiver | Vet (business or record link) |
|---|---|---|---|---|
| Edit an owner/family entry | yes | yes | no | no |
| Edit an entry a vet added | no (409 `vet_entry`) | no | no | their own notes, through their own routes |
| Delete | yes | no | no | no |
| Read the change history | yes | yes | no | no |

An entry counts as a vet's when it has `added_by_provider_id`, came through a record link (`via_record_link`), or is
an older clinic note that carries only the clinic's name (`vet_notes.vet_name`).

## Server

- `PATCH /api/vet-record/{allergies,conditions,surgeries,lab-results,notes}` with `{id, …fields}`. A field left out
  keeps its value; a required field (allergen, condition, procedure + date, test name + date, note + date) cannot be
  emptied (400). Gate: `resolvePetLogOwner` (owner or family), then `utils/recordEdit.js`.
- `GET /api/vet-record/changes?petId=&before=&limit=` → `{available, changes, nextBefore}`. `available: false` on a
  database without 0176.
- The list GETs answer `updated_by_name` next to `created_by_name`.
- `GET /api/vet-record/summary` now admits family members (it answered 404, so every count read 0 for them) and counts
  active `pet_medications` for the Medications badge (it counted doses logged in the last 30 days).

## Database (0176)

- `updated_by_user_id` on the nine clinical tables, stamped by a BEFORE trigger (`zz_record_stamp_edit`) with
  `current_app_user_id()` only when a field a person edits changed.
- `pet_record_changes`, written only by the AFTER trigger `zz_record_change_log` (`app_record_change_log`, SECURITY
  DEFINER, pinned search path). ENABLE + FORCE RLS, SELECT for the pet's owner and active family; pawpi_app has no
  INSERT / UPDATE / DELETE. Rows go with the pet; a deleted author becomes "Former member".
- Provenance and bookkeeping columns (created_by_*, added_by_provider_id, record link columns, updated_*, owner) never
  count as an edit, so deleting an account or handing a pet over is not logged as an edit.
- Backfill: one `added` row per existing record, from the attribution it already had.

Tests: `web/test/integration/record-change-history.integration.test.ts` (routes, RLS, pet deletion, account deletion,
verify file), `mobile/src/components/Health/HealthVetRecord.editHistory.test.jsx`,
`mobile/src/components/Health/VetRecord/RecordChangesModal.test.jsx`,
`mobile/src/components/Health/VetRecord/AddVetRecordModal.edit.test.jsx`.
