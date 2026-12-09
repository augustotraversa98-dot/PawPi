-- Verification for migration 0175 (business calendar appointment → owner's PawPi app).
-- Run in the Supabase SQL editor AFTER 0175. EVERY row should read PASS.
with fn as (
  select p.oid, p.prosecdef, p.proconfig, p.prosrc
  from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname = 'app_provider_book_for_client'
),
checks as (
  -- 1. exactly one function with that name
  select 1 as ord,
         'function present: app_provider_book_for_client' as check_name,
         count(*)::text as detail,
         case when count(*) = 1 then 'PASS' else 'FAIL' end as status
  from fn

  union all
  -- 2. SECURITY DEFINER with a pinned search_path
  select 2,
         'definer + search_path = public, pg_temp',
         coalesce(string_agg('definer=' || prosecdef || ' cfg=' || coalesce(array_to_string(proconfig, ';'), '-'), ' | '), '(missing)'),
         case when bool_and(prosecdef)
                   and bool_and(array_to_string(proconfig, ';') like '%search_path=public, pg_temp%')
              then 'PASS' else 'FAIL' end
  from fn

  union all
  -- 3. gated on active staff of the provider
  select 3,
         'checks app_is_active_staff_of before anything else',
         coalesce(bool_and(prosrc like '%app_is_active_staff_of(p_provider_id)%')::text, '(missing)'),
         case when bool_and(prosrc like '%app_is_active_staff_of(p_provider_id)%') then 'PASS' else 'FAIL' end
  from fn

  union all
  -- 4. pawpi_app can run it
  select 4,
         'EXECUTE granted to pawpi_app',
         coalesce(bool_and(has_function_privilege('pawpi_app', oid, 'EXECUTE'))::text, '(missing)'),
         case when bool_and(has_function_privilege('pawpi_app', oid, 'EXECUTE')) then 'PASS' else 'FAIL' end
  from fn

  union all
  -- 5. PUBLIC / anon / authenticated cannot
  select 5,
         'no EXECUTE for PUBLIC / anon / authenticated',
         count(*)::text || ' grant(s)',
         case when count(*) = 0 then 'PASS' else 'FAIL' end
  from fn, (values ('public'), ('anon'), ('authenticated')) as r(role)
  where (r.role = 'public' or exists (select 1 from pg_roles where rolname = r.role))
    and has_function_privilege(r.role, fn.oid, 'EXECUTE')

  union all
  -- 6. vet_appointments still accepts source = 'provider' + booking_status = 'confirmed'
  select 6,
         'vet_appointments allows source=provider, booking_status=confirmed',
         count(*)::text || ' / 2',
         case when count(*) = 2 then 'PASS' else 'FAIL' end
  from pg_constraint
  where conrelid = 'public.vet_appointments'::regclass
    and (
      (conname = 'vet_appointments_source_check' and pg_get_constraintdef(oid) like '%''provider''%')
      or (conname = 'vet_appointments_booking_status_check' and pg_get_constraintdef(oid) like '%''confirmed''%')
    )
)
select ord, check_name, detail, status from checks order by ord;
