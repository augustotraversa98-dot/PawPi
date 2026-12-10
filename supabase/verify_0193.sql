-- Verification for migration 0193 (provider_sites.brand_color).
-- Read-only. Run in the Supabase SQL editor AFTER applying 0193. EVERY row should read PASS.
-- Safe to run before 0193 too: the rows then read FAIL, never error.
with checks as (
  select 1 as ord, 'provider_sites.brand_color exists (text, nullable)' as check_name,
         coalesce(max(data_type||' / nullable='||is_nullable), 'missing') as detail,
         case when count(*) = 1 and max(data_type) = 'text' and max(is_nullable) = 'YES' then 'PASS' else 'FAIL' end as status
  from information_schema.columns
  where table_schema = 'public' and table_name = 'provider_sites' and column_name = 'brand_color'

  union all
  select 2, 'brand_color check constraint (lowercase #rrggbb or NULL)',
         coalesce(max(pg_get_constraintdef(c.oid)), 'missing'),
         case when count(*) = 1 then 'PASS' else 'FAIL' end
  from pg_constraint c join pg_class t on t.oid = c.conrelid join pg_namespace n on n.oid = t.relnamespace
  where n.nspname = 'public' and t.relname = 'provider_sites' and c.conname = 'provider_sites_brand_color_check'

  union all
  select 3, 'provider_sites still ENABLE + FORCE row level security',
         count(*)::text||' / 1',
         case when count(*) = 1 then 'PASS' else 'FAIL' end
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'provider_sites' and c.relrowsecurity and c.relforcerowsecurity

  union all
  select 4, 'provider_sites policies unchanged (read + admin_all)',
         coalesce(string_agg(policyname, ', ' order by policyname), 'none'),
         case when count(*) = 2 then 'PASS' else 'FAIL' end
  from pg_policies where schemaname = 'public' and tablename = 'provider_sites'

  union all
  select 5, 'no anon / authenticated grant on provider_sites',
         count(*)::text||' grants',
         case when count(*) = 0 then 'PASS' else 'FAIL' end
  from information_schema.role_table_grants
  where table_schema = 'public' and table_name = 'provider_sites' and grantee in ('anon', 'authenticated', 'PUBLIC')
)
select check_name, detail, status from checks order by ord;
