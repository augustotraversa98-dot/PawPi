-- Verification for migration 0204 (the recipient may delete their own notifications).
-- Run in the Supabase SQL editor AFTER applying 0204. EVERY row should read PASS.
-- Read-only (catalog queries only). Safe to run any number of times.
with
pol as (select * from pg_policies where schemaname = 'public' and tablename = 'notifications'),
checks as (
  select 1 as ord, 'notifications_delete lets ONLY the recipient delete their own rows' as check_name,
         coalesce((select cmd || ': ' || qual from pol where policyname = 'notifications_delete'), '(missing)') as detail,
         case when exists (select 1 from pol where policyname = 'notifications_delete' and cmd = 'DELETE'
                           and qual ilike '%recipient_user_id = current_app_user_id()%')
              then 'PASS' else 'FAIL' end as status
  union all
  select 2, 'notifications still has NO insert policy (app_notify stays the only writer)',
         coalesce((select string_agg(policyname || ':' || cmd, ', ' order by policyname) from pol), 'none'),
         case when not exists (select 1 from pol where cmd in ('INSERT', 'ALL')) then 'PASS' else 'FAIL' end
  union all
  select 3, 'notifications keeps RLS enabled AND forced',
         (select relrowsecurity::text || ' / ' || relforcerowsecurity::text from pg_class where oid = 'public.notifications'::regclass),
         case when (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.notifications'::regclass)
              then 'PASS' else 'FAIL' end
  union all
  select 4, 'pawpi_app may delete from notifications (0019 grant)',
         has_table_privilege('pawpi_app', 'public.notifications', 'delete')::text,
         case when has_table_privilege('pawpi_app', 'public.notifications', 'delete') then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
