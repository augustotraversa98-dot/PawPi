-- Undo 0215. Links already made (clinic_patients.pet_id) and the owners' copied records stay; their bookkeeping goes.
drop trigger if exists trg_clinic_patients_link_guard on clinic_patients;
drop trigger if exists trg_clinic_clients_link_guard on clinic_clients;
drop function if exists app_clinic_patient_unlink(integer, boolean);
drop function if exists app_clinic_linked_history(integer);
drop function if exists app_clinic_invite_opt_out(integer);
drop function if exists app_clinic_invite_decline(text);
drop function if exists app_clinic_invite_accept(text, jsonb, text);
drop function if exists app_clinic_invite_confirm_start(text, text);
drop function if exists app_clinic_invite_preview(text);
drop function if exists app_clinic_invite_cancel(integer, integer);
drop function if exists app_clinic_invite_sent(integer, boolean);
drop function if exists app_clinic_invite_create(integer, integer, text, text, integer);
drop function if exists clinic_account_holds_email(integer, text);
drop function if exists clinic_invite_state(clinic_owner_invites);
drop function if exists clinic_link_guard();
drop table if exists clinic_record_copies, clinic_patient_links, clinic_owner_invite_patients, clinic_owner_invites,
  clinic_invite_opt_outs;
