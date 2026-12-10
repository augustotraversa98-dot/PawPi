-- Verification for migration 0190 (anonymous voice usage meter + admin readers for voice usage and insights sharing).
-- Read-only. Run in the Supabase SQL editor AFTER applying 0190 (the approval-gated workflow runs it for you).
-- EVERY row should read PASS.
-- Safe to run before 0190 too (the migration workflow does): the rows then read FAIL, never error. No row names the 0190
-- table directly in a FROM clause.
with checks as (
  select 1 as ord, 'voice_usage_daily exists' as check_name,
         count(*)::text||' / 1' as detail,
         case when count(*) = 1 then 'PASS' else 'FAIL' end as status
  from pg_tables
  where schemaname = 'public' and tablename = 'voice_usage_daily'

  union all
  select 2, 'voice_usage_daily ENABLE + FORCE row level security',
         count(*)::text||' / 1',
         case when count(*) = 1 then 'PASS' else 'FAIL' end
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'voice_usage_daily' and c.relrowsecurity and c.relforcerowsecurity

  union all
  select 3, 'voice_usage_daily: only an admin SELECT policy',
         coalesce(string_agg(policyname||':'||cmd, ', '), 'none'),
         case when count(*) = 1 and count(*) filter (where cmd = 'SELECT' and qual ilike '%app_is_admin%') = 1
              then 'PASS' else 'FAIL' end
  from pg_policies where schemaname = 'public' and tablename = 'voice_usage_daily'

  union all
  select 4, 'voice_usage_daily has no user / content / device column',
         coalesce(string_agg(column_name, ', '), case when to_regclass('public.voice_usage_daily') is null then 'table missing' else 'none' end),
         case when count(*) = 0 and to_regclass('public.voice_usage_daily') is not null then 'PASS' else 'FAIL' end
  from information_schema.columns
  where table_schema = 'public' and table_name = 'voice_usage_daily'
    and column_name ~ '(^|_)(user|owner|pet|auth|email|name|text|transcript|audio_url|ip|device|install|session)(_|$)'

  union all
  select 5, 'the three functions are SECURITY DEFINER with search_path pinned',
         count(*)::text||' / 3',
         case when count(*) = 3 then 'PASS' else 'FAIL' end
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('app_record_voice_usage', 'app_admin_voice_usage', 'app_admin_insights_consent')
    and p.prosecdef and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')

  union all
  select 6, 'pawpi_app can execute all three; PUBLIC cannot',
         count(*)::text||' / 3',
         case when count(*) = 3 then 'PASS' else 'FAIL' end
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('app_record_voice_usage', 'app_admin_voice_usage', 'app_admin_insights_consent')
    and has_function_privilege('pawpi_app', p.oid, 'execute')
    and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                    where a.grantee = 0 and a.privilege_type = 'EXECUTE')

  union all
  select 7, 'the two admin readers check app_is_admin()',
         count(*)::text||' / 2',
         case when count(*) = 2 then 'PASS' else 'FAIL' end
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('app_admin_voice_usage', 'app_admin_insights_consent')
    and p.prosrc ilike '%app_is_admin()%'
)
select ord, check_name, detail, status from checks order by ord;
