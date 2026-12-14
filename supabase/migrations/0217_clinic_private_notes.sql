-- 0217: a clinic's private notes about ONE visit or dose, and what its old file said of a death.
--
-- Additive, three nullable text columns; no data changes. Needs 0210. Both tables already have RLS forced with
-- member-scoped policies, and new columns fall under them and under pawpi_app's existing grants.
--
--   internal_notes  old systems write "INTERNO: debe 2 consultas" in the same box the owner may read. The importer moves
--                   those words here. No owner function returns this column: not the invitation preview, not
--                   app_clinic_linked_history (0215, 0216), so it never reaches the owner's app.
--   deceased_note   "fallecido 01/2023", in the file's own words: deceased_on (0210) needs a whole day.

alter table clinic_visits     add column if not exists internal_notes text;
alter table clinic_treatments add column if not exists internal_notes text;
alter table clinic_patients   add column if not exists deceased_note text;
