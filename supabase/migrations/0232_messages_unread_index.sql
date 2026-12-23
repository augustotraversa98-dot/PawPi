-- 0232_messages_unread_index.sql
--
-- WHY: /api/threads/unread-count's default (no ?side) branch counts unread messages
-- across every thread the caller participates in. Its WHERE (sender_user_id <> me AND
-- read_at IS NULL) has no index to lean on — messages(read_at) was never indexed — so
-- Postgres scans the whole table. A partial index on the unread rows only (almost
-- always a small fraction of all messages) makes that lookup cheap.
--
-- Additive only (CREATE INDEX IF NOT EXISTS) — no RLS, grant, or data change.

create index if not exists idx_messages_thread_id_unread
  on messages (thread_id)
  where read_at is null;
