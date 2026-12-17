-- Verification for migration 0225 (reminders on imported patients). Run AFTER applying 0225. EVERY row reads PASS.
-- Read-only (catalog queries only).
with t as (
  select c.oid, c.relrowsecurity, c.relforcerowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
  where c.relname = 'clinic_care_plans' and c.relkind = 'r'
),
f as (
  select p.prosecdef, p.proconfig, p.oid
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
  where p.proname = 'app_clinic_deliver_care_plans'
),
checks as (
  select 1 as ord, 'clinic_care_plans is there' as check_name,
         (select count(*)::text from t) as detail,
         case when (select count(*) from t) = 1 then 'PASS' else 'FAIL' end as status
  union all
  select 2, 'row security is on and forced',
         (select 'enabled=' || relrowsecurity::text || ', forced=' || relforcerowsecurity::text from t),
         case when (select relrowsecurity and relforcerowsecurity from t) then 'PASS' else 'FAIL' end
  union all
  select 3, 'only the clinic''s active staff policy',
         (select coalesce(string_agg(policyname, ', '), 'none') from pg_policies
          where schemaname = 'public' and tablename = 'clinic_care_plans'),
         case when (select count(*) from pg_policies where schemaname = 'public' and tablename = 'clinic_care_plans') = 1
               and exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'clinic_care_plans'
                             and policyname = 'clinic_care_plans_staff_all' and qual like '%app_is_active_staff_of%')
              then 'PASS' else 'FAIL' end
  union all
  select 4, 'the delivery function is DEFINER with a pinned search path',
         (select coalesce(string_agg('definer=' || prosecdef::text || ':' || coalesce(array_to_string(proconfig, ','), 'UNPINNED'), ' | '), 'none') from f),
         case when (select count(*) from f where prosecdef and array_to_string(proconfig, ',') like '%search_path=public, pg_temp%') = 1
              then 'PASS' else 'FAIL' end
  union all
  select 5, 'only pawpi_app may run it',
         (select coalesce(array_to_string(p.proacl, ','), 'default (PUBLIC)') from pg_proc p join f on f.oid = p.oid),
         case when (select has_function_privilege('pawpi_app', oid, 'execute') from f)
               -- an entry starting with '=' is PUBLIC
               and (select p.proacl is not null and not exists (select 1 from unnest(p.proacl) e where e::text like '=%')
                    from pg_proc p join f on f.oid = p.oid)
              then 'PASS' else 'FAIL' end
  union all
  select 6, 'it only delivers for the owner of the linked pet',
         (select case when pg_get_functiondef(oid) like '%owner_user_id = v_uid%' then 'owner checked' else 'OWNER NOT CHECKED' end from f),
         case when (select pg_get_functiondef(oid) like '%owner_user_id = v_uid%' from f) then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
