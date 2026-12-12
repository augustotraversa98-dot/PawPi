-- 0201_service_client_changes.sql
-- Each service says whether CLIENTS may cancel or reschedule a booking of it themselves (Tats 2026-12-12):
--   client_can_cancel     default TRUE  (keeps today's behaviour: an owner can cancel an upcoming booking).
--                         When a cancelled booking was paid online, the business decides and sends the refund.
--   client_can_reschedule default FALSE (new: the owner moves the booking to another open slot of the same service;
--                         the old slot is freed and the new one booked in the same row).
-- Plus notification type 'booking_refunded' (the business refunded a cancelled, paid booking).
-- Two columns on an existing table + one CHECK list entry. NO new table, NO policy, NO function, NO grant change.
-- The app reads both through to_jsonb(...) and only writes them once they exist, so it works before and after.
--
-- ROLLBACK: alter table provider_services drop column client_can_cancel, drop column client_can_reschedule;
--           (re-run 0200's section 4 to restore the previous notification type list).
-- RUN AS postgres.

alter table provider_services add column if not exists client_can_cancel boolean not null default true;
alter table provider_services add column if not exists client_can_reschedule boolean not null default false;

-- notification type
alter table notifications drop constraint if exists notifications_type_check;
alter table notifications add constraint notifications_type_check
  check (type = any (array[
    -- existing (through 0200)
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
    -- the business refunded a cancelled, paid booking (this migration)
    'booking_refunded'
  ]::text[]));
