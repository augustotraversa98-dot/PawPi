-- Undo 0216. CAREFUL: the clinic's private notes about visits and doses, and which patients have died, are lost with
-- their columns. The calendar entries the import made stay (they are ordinary entries). Owners' copied conditions and
-- allergies stay too; only their bookkeeping goes. Run it with the app code that uses these tables already reverted.
delete from clinic_record_copies where source_kind = 'alert';
alter table clinic_record_copies drop constraint if exists clinic_record_copies_source_check;
alter table clinic_record_copies add constraint clinic_record_copies_source_check
  check (source_kind = any (array['visit','weight','treatment']::text[]));
alter table clinic_record_copies drop constraint if exists clinic_record_copies_target_check;
alter table clinic_record_copies add constraint clinic_record_copies_target_check check (target_table = any (array[
  'pet_vaccinations','pet_medications','pet_preventive_treatments','vet_notes','health_weight_logs']::text[]));
alter table clinic_import_rows drop column if exists clinic_appointment_id;
alter table clinic_clients  drop column if exists external_ref;
alter table clinic_patients drop column if exists external_ref, drop column if exists is_deceased, drop column if exists deceased_note;
alter table clinic_visits     drop column if exists internal_notes;
alter table clinic_treatments drop column if exists internal_notes;
-- Then re-run the body of app_clinic_linked_history from 0215 BEFORE dropping the tables it reads.
drop table if exists clinic_appointments;
drop table if exists clinic_patient_alerts;
