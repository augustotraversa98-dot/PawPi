-- Undo 0217. CAREFUL: the clinic's private notes about visits and doses are lost with their columns, so export them
-- first. Run it with the app code that reads them already reverted.
alter table clinic_visits     drop column if exists internal_notes;
alter table clinic_treatments drop column if exists internal_notes;
alter table clinic_patients   drop column if exists deceased_note;
