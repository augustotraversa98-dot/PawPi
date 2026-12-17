-- Verification for migration 0221 (WhatsApp invitations, booking codes). Run AFTER applying 0221.
-- EVERY row should read PASS. Read-only (catalog queries only).
with cols as (
  select table_name || '.' || column_name as c, is_nullable, column_default from information_schema.columns
  where table_schema = 'public' and (table_name, column_name) in (
    ('clinic_owner_invites', 'channel'), ('clinic_owner_invites', 'phone_last4'),
    ('vet_appointments', 'booking_code'), ('vet_appointments', 'origin'),
    ('clinic_appointments', 'booking_code'), ('clinic_appointments', 'external_number'))
),
fns(name, args) as (
  values ('app_new_booking_code', 0), ('app_clinic_invite_create', 6), ('app_clinic_invite_preview', 1),
         ('app_clinic_invite_confirm_start', 2), ('app_clinic_invite_accept', 3), ('app_clinic_invite_opt_out', 1)
),
f as (
  select p.oid, p.proname, p.proacl, p.prosrc, array_to_string(p.proconfig, ',') as config
  from pg_proc p join fns on fns.name = p.proname and fns.args = p.pronargs
  where p.pronamespace = 'public'::regnamespace
),
checks as (
  select 1 as ord, 'the six columns exist' as check_name,
         (select coalesce(string_agg(c, ', ' order by c), 'missing') from cols) as detail,
         case when (select count(*) from cols) = 6 then 'PASS' else 'FAIL' end as status
  union all
  select 2, 'every booking gets its own code',
         (select coalesce(string_agg(indexname::text, ', ' order by indexname::text), 'none') from pg_indexes
          where schemaname = 'public' and indexname like 'uq%appointments_booking_code'),
         case when (select count(*) from pg_indexes where schemaname = 'public'
                      and indexname in ('uq_vet_appointments_booking_code', 'uq_clinic_appointments_booking_code')
                      and indexdef like 'CREATE UNIQUE INDEX%') = 2
               and (select count(*) from cols where c like '%.booking_code' and is_nullable = 'NO'
                      and column_default like '%app_new_booking_code()%') = 2 then 'PASS' else 'FAIL' end
  union all
  select 3, 'the six functions exist once, pin their search_path, and only pawpi_app can run them',
         (select coalesce(string_agg(proname::text, ', ' order by proname::text), 'none') from f),
         case when (select count(*) from f where config like '%search_path=%'
                      and has_function_privilege('pawpi_app', oid, 'execute') and proacl is not null
                      and not exists (select 1 from aclexplode(proacl) a where a.grantee = 0)) = 6
               and (select count(*) from pg_proc where pronamespace = 'public'::regnamespace
                      and proname in (select name from fns)) = 6 then 'PASS' else 'FAIL' end
  union all
  select 4, 'accepting by WhatsApp asks for the digits of the phone',
         (select count(*)::text from f where proname = 'app_clinic_invite_accept' and prosrc like '%confirm_phone%'),
         case when exists (select 1 from f where proname = 'app_clinic_invite_accept' and prosrc like '%confirm_phone%'
                             and prosrc like '%phone_last4%') then 'PASS' else 'FAIL' end
  union all
  select 5, 'an invitation has an email or the digits of a phone',
         (select coalesce(string_agg(conname::text, ', '), 'missing') from pg_constraint
          where conname = 'clinic_owner_invites_channel_check'),
         case when exists (select 1 from pg_constraint where conname = 'clinic_owner_invites_channel_check' and convalidated)
              then 'PASS' else 'FAIL' end
  union all
  select 6, 'the tables still force row level security',
         (select string_agg(relname::text, ', ' order by relname::text) from pg_class
          where relnamespace = 'public'::regnamespace and relrowsecurity and relforcerowsecurity
            and relname in ('clinic_owner_invites', 'vet_appointments', 'clinic_appointments')),
         case when (select count(*) from pg_class
                    where relnamespace = 'public'::regnamespace and relrowsecurity and relforcerowsecurity
                      and relname in ('clinic_owner_invites', 'vet_appointments', 'clinic_appointments')) = 3
              then 'PASS' else 'FAIL' end
)
select check_name, detail, status from checks order by ord;
