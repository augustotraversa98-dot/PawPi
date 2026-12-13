-- 0211_clinic_file_codes.sql
-- HUMAN-APPLIED through the approval-gated "DB migration" workflow. Verify: supabase/verify_0211.sql (every row PASS).
-- Apply AFTER 0210_clinic_file.sql.
--
-- WHY. Almost everything in a medical record is free text, so a question as ordinary as "which dogs are due for
-- rabies" is a string search. "Antirrábica", "Rabia", "Rabies" and "antirrábica (ref.)" are four records of the same
-- dose, and the daycare's required-vaccine check compares names letter by letter — a vaccinated pet is reported as
-- missing when the daycare asks for "Rabies" and the record says "Antirrábica". The import is about to write
-- thousands of such rows, so the codes belong in the schema BEFORE the first vet brings their file over, not after.
--
-- THE RULE: a CODE BESIDE THE TEXT, never instead of it. Every column here is additive and nullable. What the vet
-- wrote stays exactly as written in the column it is already in — medico-legally it has to, and the detail in a note
-- is the point of the note. The code is a second column next to it, so the row can be found, counted and compared.
-- A null code is always allowed and is what an unclear row gets: the importer proposes a code, the vet confirms it,
-- and nothing guesses. The vocabulary and the matching live in one place in the app
-- (anything/apps/web/src/lib/medical/taxonomy.js); this migration pins the same keys in the database.
--
-- WHAT. Additive and re-runnable, no data rewritten, no column dropped:
--   1. clinic_patients.species_key   — migration 0178's eight species keys, beside the free-text `species`.
--   2. clinic_visits.visit_type      — why the animal came in (checkup | vaccination | illness | …).
--   3. clinic_visits.body_systems    — text[] of what the diagnosis is about (kidney, skin, ears, …). Several apply.
--   4. clinic_treatments.vaccine_key — which vaccine a dose was, beside the name the vet typed.
--   5. The indexes those three questions are actually asked by.
--
-- RLS: nothing to do. All three tables already ENABLE + FORCE row level security with one active-staff policy each
-- (0210); a new column is covered by the existing policy. No new table, no function, no grant.

-- ════════════════════════════════════════════════════════════════════════════════
-- 1. clinic_patients.species_key — the same eight keys as pets.species (0178)
-- ════════════════════════════════════════════════════════════════════════════════
alter table clinic_patients add column if not exists species_key text;

alter table clinic_patients drop constraint if exists clinic_patients_species_key_check;
alter table clinic_patients add constraint clinic_patients_species_key_check
  check (
    species_key is null
    or species_key = any (array['dog','cat','bird','horse','reptile','small_mammal','fish','other']::text[])
  );

comment on column clinic_patients.species_key is
  'Stable species key, the same eight as pets.species (0178): dog | cat | bird | horse | reptile | small_mammal | '
  'fish | other. NULL until someone is sure — never guessed, never translated. The free-text `species` column keeps '
  'what the clinic wrote.';

-- ════════════════════════════════════════════════════════════════════════════════
-- 2 + 3. clinic_visits.visit_type and .body_systems
-- ════════════════════════════════════════════════════════════════════════════════
alter table clinic_visits add column if not exists visit_type   text;
alter table clinic_visits add column if not exists body_systems text[] not null default '{}';

alter table clinic_visits drop constraint if exists clinic_visits_visit_type_check;
alter table clinic_visits add constraint clinic_visits_visit_type_check
  check (
    visit_type is null
    or visit_type = any (array[
      'checkup','vaccination','illness','injury','surgery','dental','follow_up','emergency','euthanasia','other'
    ]::text[])
  );

-- `<@` keeps the array to known keys; an empty array is always allowed (it is the default: nothing tagged yet).
alter table clinic_visits drop constraint if exists clinic_visits_body_systems_check;
alter table clinic_visits add constraint clinic_visits_body_systems_check
  check (
    body_systems <@ array[
      'skin','ears','eyes','teeth','digestive','urinary','kidney','heart','respiratory','joints','nervous',
      'endocrine','reproductive','blood','cancer','behaviour','parasites','other'
    ]::text[]
  );

comment on column clinic_visits.visit_type is
  'Why the animal came in: checkup | vaccination | illness | injury | surgery | dental | follow_up | emergency | '
  'euthanasia | other. NULL when unclear. The free-text `reason` keeps what the vet wrote.';
comment on column clinic_visits.body_systems is
  'What the consultation was about, zero or more of the taxonomy''s body systems (kidney, skin, ears, …). Empty '
  'means nothing has been tagged, never "nothing found". `diagnosis` keeps the vet''s own words.';

-- ════════════════════════════════════════════════════════════════════════════════
-- 4. clinic_treatments.vaccine_key
-- ════════════════════════════════════════════════════════════════════════════════
alter table clinic_treatments add column if not exists vaccine_key text;

alter table clinic_treatments drop constraint if exists clinic_treatments_vaccine_key_check;
alter table clinic_treatments add constraint clinic_treatments_vaccine_key_check
  check (
    vaccine_key is null
    or vaccine_key = any (array[
      'rabies','canine_quintuple','canine_sextuple','canine_octuple','kennel_cough','leptospirosis','leishmania',
      'giardia','feline_triple','feline_cuadruple','feline_leukemia'
    ]::text[])
  );

-- A vaccine key only makes sense on a vaccine; nothing else may carry one.
alter table clinic_treatments drop constraint if exists clinic_treatments_vaccine_key_kind_check;
alter table clinic_treatments add constraint clinic_treatments_vaccine_key_kind_check
  check (vaccine_key is null or kind = 'vaccine');

comment on column clinic_treatments.vaccine_key is
  'Which vaccine this dose was, from the app''s taxonomy; only on kind = ''vaccine''. NULL when the written name is '
  'not one we know or could be two of them. What it protects against is derived from the key in the app, so a '
  'required-dose check asks "covers rabies" instead of comparing names.';

-- ════════════════════════════════════════════════════════════════════════════════
-- 5. The indexes these codes exist to be asked by
-- ════════════════════════════════════════════════════════════════════════════════
create index if not exists idx_clinic_patients_species
  on clinic_patients (provider_id, species_key)
  where deleted_at is null and species_key is not null;

create index if not exists idx_clinic_visits_type
  on clinic_visits (provider_id, visit_type, visit_date desc)
  where deleted_at is null and visit_type is not null;

-- GIN, because the question is "which patients have anything to do with kidneys".
create index if not exists idx_clinic_visits_body_systems
  on clinic_visits using gin (body_systems)
  where deleted_at is null;

-- "Who is due for rabies this month" — the whole point of the key.
create index if not exists idx_clinic_treatments_vaccine_due
  on clinic_treatments (provider_id, vaccine_key, next_due_on)
  where deleted_at is null and vaccine_key is not null;
