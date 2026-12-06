-- Verification for migration 0170 (per-user onboarding focus).
-- Run in the Supabase SQL editor AFTER applying 0170. EVERY row should read PASS.
with checks as (
  select 1 as ord, 'user_profiles.onboarding_focus column exists (text[])' as check_name,
         coalesce(max(data_type || '/' || udt_name), 'absent') as detail,
         case when count(*) = 1 and max(udt_name) = '_text' then 'PASS' else 'FAIL' end as status
  from information_schema.columns
  where table_schema = 'public' and table_name = 'user_profiles' and column_name = 'onboarding_focus'

  union all
  select 2, 'column is nullable with no default (no fabricated value)',
         coalesce(max(is_nullable || ' / default ' || coalesce(column_default, 'none')), 'absent'),
         case when max(is_nullable) = 'YES' and max(column_default) is null and count(*) = 1 then 'PASS' else 'FAIL' end
  from information_schema.columns
  where table_schema = 'public' and table_name = 'user_profiles' and column_name = 'onboarding_focus'

  union all
  select 3, 'CHECK constraint present (fixed option set)',
         coalesce(max(pg_get_constraintdef(oid)), 'absent'),
         case when count(*) = 1 and max(pg_get_constraintdef(oid)) like '%training%' then 'PASS' else 'FAIL' end
  from pg_constraint
  where conrelid = 'public.user_profiles'::regclass and conname = 'user_profiles_onboarding_focus_check'

  union all
  select 4, 'no backfill: every value is NULL or a valid set',
         -- Read through to_jsonb so this row reads FAIL (not an error) on a database where 0170 is not applied yet.
         (select count(*) from user_profiles up where jsonb_typeof(to_jsonb(up) -> 'onboarding_focus') = 'array')::text || ' non-null',
         case when exists (select 1 from information_schema.columns
                           where table_schema = 'public' and table_name = 'user_profiles' and column_name = 'onboarding_focus')
               and not exists (
                select 1 from user_profiles up
                where jsonb_typeof(to_jsonb(up) -> 'onboarding_focus') = 'array'
                  and not ((to_jsonb(up) -> 'onboarding_focus') <@ '["health","tracking","social","training"]'::jsonb)
              ) then 'PASS' else 'FAIL' end

  union all
  select 5, 'user_profiles RLS unchanged (still the documented RLS-exempt identity table)',
         case when c.relrowsecurity then 'RLS on' else 'RLS off' end,
         case when not c.relrowsecurity then 'PASS' else 'FAIL' end
  from pg_class c
  where c.oid = 'public.user_profiles'::regclass

  union all
  select 6, 'anon / authenticated hold no privilege on user_profiles',
         coalesce(string_agg(grantee || ':' || privilege_type, ', '), 'none'),
         case when count(*) = 0 then 'PASS' else 'FAIL' end
  from information_schema.role_table_grants
  where table_schema = 'public' and table_name = 'user_profiles'
    and grantee in ('anon', 'authenticated', 'PUBLIC')

  union all
  select 7, 'pawpi_app can UPDATE user_profiles (the route''s writer)',
         case when has_table_privilege('pawpi_app', 'public.user_profiles', 'UPDATE') then 'yes' else 'no' end,
         case when has_table_privilege('pawpi_app', 'public.user_profiles', 'UPDATE') then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
