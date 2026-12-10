-- Verification for migration 0193 (anonymous behaviour counters + admin reader).
-- Read-only. Run in the Supabase SQL editor AFTER applying 0193 (the approval-gated workflow runs it for you).
-- EVERY row should read PASS.
-- Safe to run before 0193 too (the migration workflow does): the rows then read FAIL, never error. No row names the 0193
-- table directly in a FROM clause.
with checks as (
  select 1 as ord, 'behaviour_daily exists' as check_name,
         count(*)::text||' / 1' as detail,
         case when count(*) = 1 then 'PASS' else 'FAIL' end as status
  from pg_tables
  where schemaname = 'public' and tablename = 'behaviour_daily'

  union all
  select 2, 'behaviour_daily ENABLE + FORCE row level security',
         count(*)::text||' / 1',
         case when count(*) = 1 then 'PASS' else 'FAIL' end
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'behaviour_daily' and c.relrowsecurity and c.relforcerowsecurity

  union all
  select 3, 'behaviour_daily: only an admin SELECT policy',
         coalesce(string_agg(policyname||':'||cmd, ', '), 'none'),
         case when count(*) = 1 and count(*) filter (where cmd = 'SELECT' and qual ilike '%app_is_admin%') = 1
              then 'PASS' else 'FAIL' end
  from pg_policies where schemaname = 'public' and tablename = 'behaviour_daily'

  union all
  select 4, 'behaviour_daily has no user / pet / content / device / place column',
         coalesce(string_agg(column_name, ', '), case when to_regclass('public.behaviour_daily') is null then 'table missing' else 'none' end),
         case when count(*) = 0 and to_regclass('public.behaviour_daily') is not null then 'PASS' else 'FAIL' end
  from information_schema.columns
  where table_schema = 'public' and table_name = 'behaviour_daily'
    and column_name ~ '(^|_)(user|owner|pet|auth|email|name|text|transcript|audio|ip|device|install|session|lat|lng|area|address)(_|$)'

  union all
  select 5, 'both functions are SECURITY DEFINER with search_path pinned',
         count(*)::text||' / 2',
         case when count(*) = 2 then 'PASS' else 'FAIL' end
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('app_record_behaviour', 'app_admin_behaviour')
    and p.prosecdef and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')

  union all
  select 6, 'pawpi_app can execute both; PUBLIC cannot',
         count(*)::text||' / 2',
         case when count(*) = 2 then 'PASS' else 'FAIL' end
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('app_record_behaviour', 'app_admin_behaviour')
    and has_function_privilege('pawpi_app', p.oid, 'execute')
    and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                    where a.grantee = 0 and a.privilege_type = 'EXECUTE')

  union all
  select 7, 'the writer honours the insights opt-out and skips demo / testing accounts',
         count(*)::text||' / 1',
         case when count(*) = 1 then 'PASS' else 'FAIL' end
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'app_record_behaviour'
    and p.prosrc ilike '%insights_consents%' and p.prosrc ilike '%is_demo%' and p.prosrc ilike '%sees_test_data%'

  union all
  select 8, 'the admin reader checks app_is_admin()',
         count(*)::text||' / 1',
         case when count(*) = 1 then 'PASS' else 'FAIL' end
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'app_admin_behaviour'
    and p.prosrc ilike '%app_is_admin()%'
)
select ord, check_name, detail, status from checks order by ord;
