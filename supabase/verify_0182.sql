-- Verification for migration 0182 (anonymized insights foundation: consent ledger, demand signals, k-anonymous aggregates).
-- Read-only. Run in the Supabase SQL editor AFTER applying 0182 (the approval-gated workflow runs it for you).
-- EVERY row should read PASS.
-- Safe to run before 0182 too (the migration workflow does): rows 1-8 then read FAIL, never error. No row names a 0182
-- table directly: to_regclass() and a query string chosen at run time keep the parser away from missing relations.
with checks as (
  select 1 as ord, 'the three tables exist' as check_name,
         count(*)::text||' / 3' as detail,
         case when count(*) = 3 then 'PASS' else 'FAIL' end as status
  from pg_tables
  where schemaname = 'public' and tablename in ('insights_consents', 'demand_signals', 'insights_aggregates')

  union all
  select 2, 'all three ENABLE + FORCE row level security',
         count(*)::text||' / 3',
         case when count(*) = 3 then 'PASS' else 'FAIL' end
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname in ('insights_consents', 'demand_signals', 'insights_aggregates')
    and c.relrowsecurity and c.relforcerowsecurity

  union all
  select 3, 'insights_consents: owner SELECT + owner INSERT policies, no UPDATE/DELETE policy (append-only)',
         string_agg(policyname||':'||cmd, ', ' order by policyname),
         case when count(*) filter (where cmd = 'SELECT') = 1 and count(*) filter (where cmd = 'INSERT') = 1
                   and count(*) filter (where cmd in ('UPDATE', 'DELETE', 'ALL')) = 0
              then 'PASS' else 'FAIL' end
  from pg_policies where schemaname = 'public' and tablename = 'insights_consents'

  union all
  select 4, 'demand_signals + insights_aggregates: only an admin SELECT policy each',
         string_agg(tablename||'.'||policyname||':'||cmd, ', ' order by tablename),
         case when count(*) = 2 and count(*) filter (where cmd = 'SELECT' and qual ilike '%app_is_admin%') = 2
              then 'PASS' else 'FAIL' end
  from pg_policies where schemaname = 'public' and tablename in ('demand_signals', 'insights_aggregates')

  union all
  select 5, 'demand_signals has no user / free-text / location column',
         coalesce(string_agg(column_name, ', '), case when to_regclass('public.demand_signals') is null then 'table missing' else 'none' end),
         case when count(*) = 0 and to_regclass('public.demand_signals') is not null then 'PASS' else 'FAIL' end
  from information_schema.columns
  where table_schema = 'public' and table_name = 'demand_signals'
    and column_name ~ '(^|_)(user|owner|pet|auth|email|name|query|text|lat|lng|lon|latitude|longitude|ip|device|install|session)(_|$)'

  union all
  select 6, 'insights_aggregates k-anonymity CHECK (>= 10 owners / >= 10 events) is present',
         count(*)::text||' / 1',
         case when count(*) = 1 then 'PASS' else 'FAIL' end
  from pg_constraint
  where conrelid = to_regclass('public.insights_aggregates') and conname = 'insights_aggregates_k_check' and contype = 'c'
    and pg_get_constraintdef(oid) ilike '%sample_owners >= 10%' and pg_get_constraintdef(oid) ilike '%sample_events >= 10%'

  union all
  select 7, 'both functions are SECURITY DEFINER with search_path pinned',
         count(*)::text||' / 2',
         case when count(*) = 2 then 'PASS' else 'FAIL' end
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('app_record_demand_signal', 'app_refresh_insights')
    and p.prosecdef and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')

  union all
  select 8, 'pawpi_app can execute both; PUBLIC cannot',
         count(*)::text||' / 2',
         case when count(*) = 2 then 'PASS' else 'FAIL' end
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('app_record_demand_signal', 'app_refresh_insights')
    and has_function_privilege('pawpi_app', p.oid, 'execute')
    and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                    where a.grantee = 0 and a.privilege_type = 'EXECUTE')

  union all
  select 9, 'no aggregate cell below the k threshold',
         n::text||' / 0',
         case when n = 0 then 'PASS' else 'FAIL' end
  from (
    select (xpath('/row/n/text()', query_to_xml(
             case when to_regclass('public.insights_aggregates') is null then 'select 0 as n'
                  else 'select count(*) as n from public.insights_aggregates
                        where (dataset = ''pet_health'' and coalesce(sample_owners, 0) < 10)
                           or (dataset = ''demand'' and coalesce(sample_events, 0) < 10)' end,
             false, true, '')))[1]::text::int as n
  ) k
)
select ord, check_name, detail, status from checks order by ord;
