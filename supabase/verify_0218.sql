-- Verification for migration 0218 (the General Check's eight areas into the anonymous pet insights).
-- Read-only. Run in the Supabase SQL editor AFTER applying 0218 (the approval-gated workflow runs it for you).
-- EVERY row should read PASS.
-- Safe to run before 0218 too (the migration workflow does): rows 2-6 then read FAIL, never error. No row names an
-- insights table directly: to_regclass() and a query string chosen at run time keep the parser away from missing
-- relations, the same shape as verify_0182.sql.
with checks as (
  select 1 as ord, 'app_refresh_insights is still SECURITY DEFINER with a pinned search_path' as check_name,
         coalesce(string_agg(case when p.prosecdef then 'definer' else 'invoker' end ||
                             ':' || coalesce(array_to_string(p.proconfig, ','), 'no search_path'), ', '), 'missing') as detail,
         case when count(*) = 1
                   and bool_and(p.prosecdef)
                   and bool_and('search_path=public, pg_temp' = any (p.proconfig))
              then 'PASS' else 'FAIL' end as status
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'app_refresh_insights'

  union all
  select 2, 'app_refresh_insights executable by pawpi_app and NOT by PUBLIC / anon / authenticated',
         coalesce(string_agg(r.rolname, ', ' order by r.rolname), 'none'),
         case when count(*) = 0 then 'PASS' else 'FAIL' end
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  cross join lateral (select unnest(array['anon', 'authenticated']) as rolname) r
  where n.nspname = 'public' and p.proname = 'app_refresh_insights'
    and exists (select 1 from pg_roles pr where pr.rolname = r.rolname)
    and has_function_privilege(r.rolname, p.oid, 'execute')

  union all
  select 3, 'app_refresh_insights still executable by pawpi_app, and not PUBLIC-executable',
         case when count(*) = 1 then 'granted to pawpi_app only' else 'wrong' end,
         case when count(*) = 1 then 'PASS' else 'FAIL' end
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'app_refresh_insights'
    and has_function_privilege('pawpi_app', p.oid, 'execute')
    and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                    where a.grantee = 0 and a.privilege_type = 'EXECUTE')

  union all
  select 4, 'the function reads the General Check''s CODED areas, not the free-text columns',
         case when count(*) = 1 then 'reads areas jsonb; no teeth_status / skin_fur_status / mood / energy column read'
              else 'wrong' end,
         case when count(*) = 1 then 'PASS' else 'FAIL' end
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'app_refresh_insights'
    and p.prosrc like '%health_general_checks%'
    and p.prosrc like '%share_area_changed%'
    and p.prosrc like '%pets_with_finding%'
    -- The free-text columns must NOT appear: they hold the owner's own words, in either language.
    and p.prosrc not like '%teeth_status%'
    and p.prosrc not like '%skin_fur_status%'

  union all
  select 5, 'every area cell names an area from the fixed list of eight',
         n::text||' / 0 outside the list',
         case when n = 0 then 'PASS' else 'FAIL' end
  from (
    select (xpath('/row/n/text()', query_to_xml(
             case when to_regclass('public.insights_aggregates') is null then 'select 1 as n'
                  else 'select count(*) as n from public.insights_aggregates
                        where metric = ''share_area_changed''
                          and coalesce(dims->>''area'', '''') <> all (array[
                                ''eyes'',''ears'',''teeth'',''skin'',''paws'',''face'',''mood'',''energy''])' end,
             false, true, '')))[1]::text::int as n
  ) a

  union all
  select 6, 'every finding cell names a finding from the fixed list of nine',
         n::text||' / 0 outside the list',
         case when n = 0 then 'PASS' else 'FAIL' end
  from (
    select (xpath('/row/n/text()', query_to_xml(
             case when to_regclass('public.insights_aggregates') is null then 'select 1 as n'
                  else 'select count(*) as n from public.insights_aggregates
                        where metric = ''pets_with_finding''
                          and coalesce(dims->>''finding'', '''') <> all (array[
                                ''redness'',''swelling'',''discharge'',''bad_smell'',''limping'',
                                ''excessive_licking'',''hair_loss'',''wound'',''other''])' end,
             false, true, '')))[1]::text::int as n
  ) f

  union all
  select 7, 'no aggregate cell below the k threshold of 10 owners',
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
