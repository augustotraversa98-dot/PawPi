-- Verification for migration 0232 (partial index on unread messages).
-- Run AFTER applying 0232. EVERY row reads PASS. Read-only (catalog queries only).
select 1 as ord,
       'idx_messages_thread_id_unread exists' as check_name,
       case when exists (
         select 1 from pg_indexes where schemaname = 'public' and indexname = 'idx_messages_thread_id_unread'
       ) then '(present)' else '(missing)' end as detail,
       case when exists (
         select 1 from pg_indexes where schemaname = 'public' and indexname = 'idx_messages_thread_id_unread'
       ) then 'PASS' else 'FAIL' end as status;
