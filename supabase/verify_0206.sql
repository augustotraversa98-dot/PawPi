-- Verification for migration 0206 (providers.donation_info).
-- Read-only. Run in the Supabase SQL editor AFTER applying 0206. EVERY row should read PASS.
-- Safe to run before 0206 too: the rows then read FAIL, never error.
with checks as (
  select 1 as ord, 'providers.donation_info exists (text, nullable)' as check_name,
         coalesce(string_agg(column_name||' '||data_type||' nullable='||is_nullable, '; '), 'missing') as detail,
         case when count(*) = 1 and bool_and(data_type = 'text' and is_nullable = 'YES') then 'PASS' else 'FAIL' end as status
  from information_schema.columns
  where table_schema = 'public' and table_name = 'providers' and column_name = 'donation_info'

  union all
  select 2, 'donation_info length check constraint',
         coalesce(string_agg(c.conname, ', '), 'missing'),
         case when count(*) = 1 then 'PASS' else 'FAIL' end
  from pg_constraint c join pg_class t on t.oid = c.conrelid join pg_namespace n on n.oid = t.relnamespace
  where n.nspname = 'public' and t.relname = 'providers' and c.conname = 'providers_donation_info_check'

  union all
  select 3, 'providers still ENABLE + FORCE row level security',
         count(*)::text||' / 1',
         case when count(*) = 1 then 'PASS' else 'FAIL' end
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'providers' and c.relrowsecurity and c.relforcerowsecurity

  union all
  select 4, 'no anon / authenticated grant on providers',
         count(*)::text||' grants',
         case when count(*) = 0 then 'PASS' else 'FAIL' end
  from information_schema.role_table_grants
  where table_schema = 'public' and table_name = 'providers' and grantee in ('anon', 'authenticated', 'PUBLIC')
)
select check_name, detail, status from checks order by ord;
