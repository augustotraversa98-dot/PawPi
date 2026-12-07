-- Verification for migration 0173 (business calendar: hand-added appointments + blocks).
-- Run in the Supabase SQL editor AFTER 0173. EVERY row should read PASS.
with con as (
  select conname, convalidated, pg_get_constraintdef(oid) as def
  from pg_constraint
  where conrelid = 'public.notifications'::regclass
),
checks as (
  -- 1. the table exists
  select 1 as ord,
         'table present: provider_calendar_entries' as check_name,
         (to_regclass('public.provider_calendar_entries') is not null)::text as detail,
         case when to_regclass('public.provider_calendar_entries') is not null then 'PASS' else 'FAIL' end as status

  union all
  -- 2. RLS enabled + FORCED
  select 2,
         'RLS on+forced: provider_calendar_entries',
         coalesce(bool_and(c.relrowsecurity and c.relforcerowsecurity)::text, '(missing)'),
         case when bool_and(c.relrowsecurity and c.relforcerowsecurity) then 'PASS' else 'FAIL' end
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'provider_calendar_entries'

  union all
  -- 3. exactly one policy, FOR ALL, staff-scoped
  select 3,
         'policy: provider_calendar_entries_staff_all (FOR ALL, active staff)',
         count(*)::text || ' policy / cmd=' || coalesce(string_agg(cmd, ','), '(none)'),
         case when count(*) = 1
                   and bool_and(cmd = 'ALL')
                   and bool_and(policyname = 'provider_calendar_entries_staff_all')
                   and bool_and(qual like '%app_is_active_staff_of%')
              then 'PASS' else 'FAIL' end
  from pg_policies where schemaname = 'public' and tablename = 'provider_calendar_entries'

  union all
  -- 4. kind + range checks present
  select 4,
         'checks: kind + ends_at > starts_at',
         count(*)::text || ' / 2',
         case when count(*) = 2 then 'PASS' else 'FAIL' end
  from pg_constraint
  where conrelid = to_regclass('public.provider_calendar_entries')
    and conname in ('provider_calendar_entries_kind_check', 'provider_calendar_entries_range_check')

  union all
  -- 5. busy-window fn: DEFINER, pinned search_path, reads the new table, pawpi_app can run it, PUBLIC cannot
  select 5,
         'app_provider_busy_windows: definer + search_path + includes entries + grants',
         coalesce(string_agg('definer=' || p.prosecdef || ' cfg=' || coalesce(array_to_string(p.proconfig, ';'), '-'), ' | '), '(missing)'),
         case when bool_and(p.prosecdef)
                   and bool_and(array_to_string(p.proconfig, ';') like '%search_path=public, pg_temp%')
                   and bool_and(p.prosrc like '%provider_calendar_entries%')
                   and bool_and(has_function_privilege('pawpi_app', p.oid, 'EXECUTE'))
                   and not bool_or(has_function_privilege('public', p.oid, 'EXECUTE'))
              then 'PASS' else 'FAIL' end
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname = 'app_provider_busy_windows'

  union all
  -- 6. no Data-API grants on the new table
  select 6,
         'no anon/authenticated/PUBLIC grants on provider_calendar_entries',
         count(*)::text,
         case when count(*) = 0 then 'PASS' else 'FAIL' end
  from information_schema.role_table_grants
  where table_schema = 'public' and table_name = 'provider_calendar_entries'
    and grantee in ('anon', 'authenticated', 'PUBLIC')

  union all
  -- 7. notification types: validated, 46 values, includes booking_rescheduled
  select 7,
         'notifications_type_check has booking_rescheduled (46 types)',
         coalesce((select (select count(*) from regexp_matches(def, '''[a-z_]+''::text', 'g'))::text
                   from con where conname = 'notifications_type_check'), '(missing)'),
         case when exists (
                select 1 from con c
                where c.conname = 'notifications_type_check' and c.convalidated
                  and (select count(*) from regexp_matches(c.def, '''[a-z_]+''::text', 'g')) = 46
                  and c.def like '%''booking_rescheduled''%'
                  and c.def like '%''care_share_declined''%'
              ) then 'PASS' else 'FAIL' end
)
select check_name, detail, status from checks order by ord, check_name;
