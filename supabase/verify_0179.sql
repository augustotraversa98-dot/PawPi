-- Verification for migration 0179 (faster provider discovery RLS). Run in the Supabase SQL editor AFTER applying 0179.
-- EVERY row should read PASS (8 rows). Read-only: it inspects pg_policies only and calls nothing.
with
pol as (
  select tablename, policyname, cmd, coalesce(qual, '') as qual, coalesce(with_check, '') as with_check
  from pg_policies
  where schemaname = 'public' and tablename in ('provider_locations', 'provider_capabilities')
),
checks as (
  select 1 as ord, 'provider_locations has no FOR ALL policy (SELECT skips the admin helper)' as check_name,
         coalesce((select string_agg(policyname, ',') from pol where tablename = 'provider_locations' and cmd = 'ALL'), 'none') as detail,
         case when not exists (select 1 from pol where tablename = 'provider_locations' and cmd = 'ALL') then 'PASS' else 'FAIL' end as status

  union all
  select 2, 'provider_capabilities has no FOR ALL policy',
         coalesce((select string_agg(policyname, ',') from pol where tablename = 'provider_capabilities' and cmd = 'ALL'), 'none'),
         case when not exists (select 1 from pol where tablename = 'provider_capabilities' and cmd = 'ALL') then 'PASS' else 'FAIL' end

  union all
  select 3, 'provider_locations INSERT/UPDATE/DELETE are admin-gated',
         coalesce((select string_agg(cmd || '=' || policyname, ',' order by cmd) from pol
                   where tablename = 'provider_locations' and cmd in ('INSERT', 'UPDATE', 'DELETE')), '(missing)'),
         case when (select count(*) from pol where tablename = 'provider_locations'
                      and ((cmd = 'INSERT' and with_check like '%app_is_provider_admin(provider_id)%')
                        or (cmd = 'UPDATE' and qual like '%app_is_provider_admin(provider_id)%' and with_check like '%app_is_provider_admin(provider_id)%')
                        or (cmd = 'DELETE' and qual like '%app_is_provider_admin(provider_id)%'))) = 3
                and (select count(*) from pol where tablename = 'provider_locations' and cmd in ('INSERT', 'UPDATE', 'DELETE')) = 3
              then 'PASS' else 'FAIL' end

  union all
  select 4, 'provider_capabilities INSERT/UPDATE/DELETE are admin-gated',
         coalesce((select string_agg(cmd || '=' || policyname, ',' order by cmd) from pol
                   where tablename = 'provider_capabilities' and cmd in ('INSERT', 'UPDATE', 'DELETE')), '(missing)'),
         case when (select count(*) from pol where tablename = 'provider_capabilities'
                      and ((cmd = 'INSERT' and with_check like '%app_is_provider_admin(provider_id)%')
                        or (cmd = 'UPDATE' and qual like '%app_is_provider_admin(provider_id)%' and with_check like '%app_is_provider_admin(provider_id)%')
                        or (cmd = 'DELETE' and qual like '%app_is_provider_admin(provider_id)%'))) = 3
                and (select count(*) from pol where tablename = 'provider_capabilities' and cmd in ('INSERT', 'UPDATE', 'DELETE')) = 3
              then 'PASS' else 'FAIL' end

  union all
  select 5, 'provider_locations_read checks the published provider BEFORE the staff helper',
         coalesce((select left(qual, 120) from pol where policyname = 'provider_locations_read'), '(missing)'),
         case when exists (select 1 from pol where policyname = 'provider_locations_read' and cmd = 'SELECT'
                             and position('EXISTS' in qual) > 0
                             and position('app_is_active_staff_of(provider_id)' in qual) > position('EXISTS' in qual))
              then 'PASS' else 'FAIL' end

  union all
  select 6, 'provider_capabilities_read checks the published provider BEFORE the staff helper',
         coalesce((select left(qual, 120) from pol where policyname = 'provider_capabilities_read'), '(missing)'),
         case when exists (select 1 from pol where policyname = 'provider_capabilities_read' and cmd = 'SELECT'
                             and position('EXISTS' in qual) > 0
                             and position('app_is_active_staff_of(provider_id)' in qual) > position('EXISTS' in qual))
              then 'PASS' else 'FAIL' end

  union all
  select 7, 'both tables still ENABLE + FORCE row level security',
         (select string_agg(relname || '=' || relrowsecurity::text || '/' || relforcerowsecurity::text, ',')
          from pg_class where oid in ('public.provider_locations'::regclass, 'public.provider_capabilities'::regclass)),
         case when (select count(*) from pg_class
                    where oid in ('public.provider_locations'::regclass, 'public.provider_capabilities'::regclass)
                      and relrowsecurity and relforcerowsecurity) = 2 then 'PASS' else 'FAIL' end

  union all
  select 8, 'each table has exactly 4 policies (read + insert/update/delete)',
         (select string_agg(tablename || '=' || n::text, ',') from (select tablename, count(*) n from pol group by tablename) t),
         case when (select count(*) from pol where tablename = 'provider_locations') = 4
               and (select count(*) from pol where tablename = 'provider_capabilities') = 4 then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
