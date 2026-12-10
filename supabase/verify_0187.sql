-- Verification for migration 0187 (app_leaderboard without a temporary table).
-- Run in the Supabase SQL editor AFTER applying 0187. EVERY row should read PASS.
-- Safe to run before 0187 too (the migration workflow does): it then reads FAIL, never errors.
with fn as (
  select p.prosrc, p.prosecdef,
         coalesce((select string_agg(c, ',') from unnest(coalesce(p.proconfig, '{}'::text[])) c
                   where c like 'search_path=%'), '(unpinned)') as sp,
         has_function_privilege('pawpi_app', p.oid, 'EXECUTE') as app_can,
         exists (
           select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
           left join pg_roles r on r.oid = a.grantee
           where a.privilege_type = 'EXECUTE' and (a.grantee = 0 or r.rolname in ('anon', 'authenticated'))
         ) as exposed
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname = 'app_leaderboard'
),
checks as (
  select 1 as ord, 'app_leaderboard exists once' as check_name,
         (select count(*) from fn)::text || ' / 1' as detail,
         case when (select count(*) from fn) = 1 then 'PASS' else 'FAIL' end as status

  union all
  select 2, 'no temporary table in the function (the 0187 fix)',
         coalesce((select case when prosrc like '%temporary table%' then 'creates a temp table' else 'one CTE' end from fn), '(missing)'),
         case when exists (select 1 from fn where prosrc not like '%temporary table%'
                                               and prosrc not like '%drop table%'
                                               and prosrc like '%with cohort as%')
              then 'PASS' else 'FAIL' end

  union all
  select 3, 'still DEFINER, pinned, app-only, keeps the density gate',
         coalesce((select 'secdef=' || prosecdef::text || ' ' || sp || ' exposed=' || exposed::text || ' app=' || app_can::text from fn), '(missing)'),
         case when exists (select 1 from fn where prosecdef and sp = 'search_path=public,pg_temp' and app_can and not exposed
                                               and prosrc like '%greatest(p_min_cohort, 1)%'
                                               and prosrc like '%app_pet_week_xp(%')
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
