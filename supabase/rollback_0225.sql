-- Undo 0225. Reminders already delivered stay: they are the owner's vet_care_plans rows. What was still waiting on an
-- imported record is lost.
drop function if exists app_clinic_deliver_care_plans(integer);
drop table if exists clinic_care_plans;
