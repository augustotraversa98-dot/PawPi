-- Undo for migration 0222. Links already accepted are NOT undone: a family said yes and the clinic's record is joined
-- to their pet, which is the owner's to take back from their own screen (0215's unlink), not something to drop here.
drop function if exists app_clinic_link_decide(integer, integer, boolean);
drop function if exists app_clinic_link_pending();
drop function if exists app_clinic_link_cancel(integer);
drop function if exists app_clinic_link_request(integer, integer);
drop table if exists clinic_link_requests;

-- The type list of 0220, without this migration's type.
alter table notifications drop constraint if exists notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type = any (array[
    'paw','bark','follow','lost_alert','emergency_contact','food_recall','report_received',
    'booking_requested','booking_confirmed','booking_declined','booking_cancelled',
    'adoption_under_review','adoption_approved','adoption_declined',
    'walk_request_targeted','walk_request_broadcast','walk_request_accepted','walk_request_taken',
    'welcome','pack_invite','pack_accepted','boop','weekly_digest','winback',
    'biz_booking','biz_booking_change','biz_order','biz_message','biz_adoption_application',
    'biz_review','biz_payout','biz_post_engagement','biz_follow',
    'pet_share_invite','pet_share_accepted','pet_share_declined','pet_share_revoked','pet_share_left','pet_share_owner_deleted',
    'care_access_granted','care_access_revoked',
    'care_access_requested',
    'care_share_offered','care_share_accepted','care_share_declined',
    'booking_rescheduled',
    'care_plan_sent','care_plan_answered',
    'follow_request','follow_accepted',
    'booking_payment_expired',
    'booking_refunded',
    'report_resolved','content_removed',
    'record_import_ready'
  ]::text[]));
