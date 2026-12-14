-- Verification for migration 0217 (a clinic's private notes per visit and dose). Run AFTER applying 0217.
-- EVERY row should read PASS. Read-only (catalog queries only).
with cols as (
  select table_name || '.' || column_name as c from information_schema.columns
  where table_schema = 'public' and (table_name, column_name) in (
    ('clinic_visits', 'internal_notes'), ('clinic_treatments', 'internal_notes'), ('clinic_patients', 'deceased_note'))
),
checks as (
  select 1 as ord, 'the three columns exist' as check_name,
         (select coalesce(string_agg(c, ', ' order by c), 'missing') from cols) as detail,
         case when (select count(*) from cols) = 3 then 'PASS' else 'FAIL' end as status
  union all
  select 2, 'no owner function returns a private note',
         (select coalesce(string_agg(proname::text, ', '), 'none') from pg_proc
          where pronamespace = 'public'::regnamespace and proname = 'app_clinic_linked_history'
            and prosrc ~ 'internal_notes'),
         case when exists (select 1 from pg_proc
                           where pronamespace = 'public'::regnamespace and proname = 'app_clinic_linked_history'
                             and prosrc ~ 'internal_notes') then 'FAIL' else 'PASS' end
  union all
  select 3, 'the tables still force row level security',
         (select string_agg(relname::text, ', ') from pg_class
          where relnamespace = 'public'::regnamespace and relforcerowsecurity
            and relname in ('clinic_visits', 'clinic_treatments', 'clinic_patients')),
         case when (select count(*) from pg_class
                    where relnamespace = 'public'::regnamespace and relforcerowsecurity
                      and relname in ('clinic_visits', 'clinic_treatments', 'clinic_patients')) = 3 then 'PASS' else 'FAIL' end
)
select check_name, detail, status from checks order by ord;
