-- 0233_message_pagination_indexes.sql
--
-- WHY: GET /api/threads/[id]/messages and GET /api/dm-threads/[id]/messages page a thread's
-- messages with WHERE thread_id = ... AND id < :before AND hidden_at IS NULL ORDER BY id DESC
-- LIMIT (messages) / ORDER BY created_at DESC, id DESC LIMIT (dm_messages). Only single-column
-- indexes exist on thread_id (0031, 0045), so at small scale Postgres can lean on those, but a
-- long-running thread forces a Sort over every one of its rows instead of an index-ordered scan
-- with LIMIT pushdown. These composite, hidden-row-excluding indexes match each query's actual
-- shape.
--
-- Additive only (CREATE INDEX IF NOT EXISTS) — no RLS, grant, or data change.

create index if not exists idx_messages_thread_id_id_desc
  on messages (thread_id, id desc)
  where hidden_at is null;

create index if not exists idx_dm_messages_thread_id_created_at_id_desc
  on dm_messages (thread_id, created_at desc, id desc)
  where hidden_at is null;
