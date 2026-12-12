-- 0204_notifications_delete.sql
-- The bell: swipe a notification left to delete it (Tats, 2026-12-12).
--
-- notifications (0044) had SELECT + UPDATE policies for the RECIPIENT and, on purpose, no
-- DELETE policy ("there is no row-delete path"). Under FORCE RLS that makes every pawpi_app
-- DELETE affect zero rows. This adds the one missing path: the RECIPIENT deletes THEIR OWN
-- rows. Nothing else changes: no INSERT policy (app_notify() stays the only writer), no grant
-- (pawpi_app already holds DML on every table, 0019), and nothing references notifications.id,
-- so a delete cascades nowhere.
--
-- current_app_user_id() is NULL with no identity in scope → the comparison is NULL → deny.
--
-- HUMAN-APPLIED: paste into the Supabase SQL editor, then run supabase/verify_0204.sql (every
-- row reads PASS). Idempotent: safe to run more than once.

drop policy if exists notifications_delete on notifications;
create policy notifications_delete on notifications
  for delete
  using (recipient_user_id = current_app_user_id());
