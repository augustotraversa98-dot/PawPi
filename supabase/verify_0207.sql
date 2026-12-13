-- Verification for migration 0207 (report outcome: moderator comment + report_resolved notification).
-- Read-only. Run in the Supabase SQL editor AFTER applying 0207. EVERY row should read PASS.
-- Safe to run before 0207 too: the rows then read FAIL, never error.
with checks as (
  select 1 as ord, 'content_reports outcome columns exist' as check_name,
         coalesce(string_agg(column_name, ', ' order by column_name), 'missing') as detail,
         case when count(*) = 4 then 'PASS' else 'FAIL' end as status
  from information_schema.columns
  where table_schema = 'public' and table_name = 'content_reports'
    and column_name in ('resolution_preset', 'resolution_note', 'resolved_at', 'resolved_by_user_id')

  union all
  select 2, 'resolution_preset + resolution_note checks',
         coalesce(string_agg(c.conname, ', '), 'missing'),
         case when count(*) = 2 then 'PASS' else 'FAIL' end
  from pg_constraint c join pg_class t on t.oid = c.conrelid
  where t.relname = 'content_reports'
    and c.conname in ('content_reports_resolution_note_len', 'content_reports_resolution_preset_check')

  union all
  select 3, 'notifications_type_check allows report_resolved + content_removed',
         case when count(*) = 1 then 'present' else 'missing' end,
         case when count(*) = 1 then 'PASS' else 'FAIL' end
  from pg_constraint
  where conname = 'notifications_type_check' and pg_get_constraintdef(oid) like '%''report_resolved''%'
    and pg_get_constraintdef(oid) like '%''content_removed''%'

  union all
  select 4, 'new functions: DEFINER + pinned search_path',
         count(*)::text || ' / 5',
         case when count(*) = 5 then 'PASS' else 'FAIL' end
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname in ('app_admin_open_report_ids', 'app_admin_record_report_outcome', 'app_admin_report_resolutions', 'app_admin_author_report_history', 'app_admin_report_target_author')
    and p.prosecdef
    and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')

  union all
  select 5, 'pawpi_app can execute the new functions',
         count(*)::text || ' / 5',
         case when count(*) = 5 then 'PASS' else 'FAIL' end
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname in ('app_admin_open_report_ids', 'app_admin_record_report_outcome', 'app_admin_report_resolutions', 'app_admin_author_report_history', 'app_admin_report_target_author')
    and has_function_privilege('pawpi_app', p.oid, 'execute')

  union all
  select 6, 'no PUBLIC / anon / authenticated execute on the new functions',
         count(*)::text || ' exposed',
         case when count(*) = 0 then 'PASS' else 'FAIL' end
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  cross join (values ('anon'), ('authenticated')) r(role)
  where n.nspname = 'public'
    and p.proname in ('app_admin_open_report_ids', 'app_admin_record_report_outcome', 'app_admin_report_resolutions', 'app_admin_author_report_history', 'app_admin_report_target_author')
    and (has_function_privilege(r.role, p.oid, 'execute')
         or exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0))

  union all
  select 7, 'content_reports still ENABLE + FORCE row level security',
         count(*)::text || ' / 1',
         case when count(*) = 1 then 'PASS' else 'FAIL' end
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'content_reports' and c.relrowsecurity and c.relforcerowsecurity
)
select check_name, detail, status from checks order by ord;
