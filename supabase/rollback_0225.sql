-- Undo for migration 0225. No new function was created, so dropping the table is enough.
drop table if exists clinic_patient_reminders;
