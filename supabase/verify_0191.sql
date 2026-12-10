-- Verification for migration 0191 (test-data world for the owner's own testing).
-- Read-only. The approval-gated workflow runs it before and after applying 0191. EVERY row should read PASS.
-- Safe before 0191 too: the rows then read FAIL, never error (no row names the new column outside a catalog lookup).
with checks as (
  select 1 as ord, 'user_profiles.sees_test_data exists, boolean, not null, default false' as check_name,
         coalesce(max(data_type||' / '||is_nullable||' / '||column_default), 'missing') as detail,
         case when count(*) = 1 and max(data_type) = 'boolean' and max(is_nullable) = 'NO' and max(column_default) = 'false'
              then 'PASS' else 'FAIL' end as status
  from information_schema.columns
  where table_schema = 'public' and table_name = 'user_profiles' and column_name = 'sees_test_data'

  union all
  select 2, 'system account pawpi_test_data exists and is_demo',
         count(*)::text||' / 1',
         case when count(*) = 1 then 'PASS' else 'FAIL' end
  from user_profiles where username = 'pawpi_test_data' and id = 2147000002 and is_demo

  union all
  select 3, '13 test providers, all published + is_demo + owned by the system account',
         count(*)::text||' / 13',
         case when count(*) = 13 and bool_and(is_demo and status = 'published' and owner_user_profile_id = 2147000002
                                              and slug like 'prueba-%' and name like '%(prueba)')
              then 'PASS' else 'FAIL' end
  from providers where external_source = 'pawpi_test'

  union all
  select 4, 'no test provider has a public web page (provider_sites)',
         count(*)::text||' / 0',
         case when count(*) = 0 then 'PASS' else 'FAIL' end
  from provider_sites s join providers p on p.id = s.provider_id where p.external_source = 'pawpi_test'

  union all
  select 5, 'every test provider has a location with hours',
         count(*)::text||' / 13',
         case when count(*) = 13 then 'PASS' else 'FAIL' end
  from providers p where p.external_source = 'pawpi_test'
    and exists (select 1 from provider_locations l where l.provider_id = p.id and l.hours_json is not null and l.lat is not null)

  union all
  select 6, 'bookable availability, services, products, adoption dogs',
         (select count(*) from provider_availability a join providers p on p.id = a.provider_id where p.external_source = 'pawpi_test')::text
           ||' windows, '||
         (select count(*) from provider_services s join providers p on p.id = s.provider_id where p.external_source = 'pawpi_test')::text
           ||' services, '||
         (select count(*) from shop_products s join providers p on p.id = s.provider_id where p.external_source = 'pawpi_test')::text
           ||' products, '||
         (select count(*) from adoptable_listings s join providers p on p.id = s.provider_id where p.external_source = 'pawpi_test')::text
           ||' dogs',
         case when (select count(*) from provider_availability a join providers p on p.id = a.provider_id where p.external_source = 'pawpi_test') >= 40
               and (select count(*) from provider_services s join providers p on p.id = s.provider_id where p.external_source = 'pawpi_test') >= 35
               and (select count(*) from shop_products s join providers p on p.id = s.provider_id where p.external_source = 'pawpi_test') >= 18
               and (select count(*) from adoptable_listings s join providers p on p.id = s.provider_id where p.external_source = 'pawpi_test') = 8
              then 'PASS' else 'FAIL' end

  union all
  -- Only the owner's account may see test data; at most a handful of accounts ever carry the flag. Read through to_jsonb
  -- so this row reads FAIL (not error) before the column exists.
  select 7, 'only a handful of accounts see test data, the owner''s (99) among them',
         count(*) filter (where (to_jsonb(u)->>'sees_test_data')::boolean)::text||' flagged',
         case when count(*) filter (where (to_jsonb(u)->>'sees_test_data')::boolean) between 1 and 5
               and bool_or(u.id = 99 and coalesce((to_jsonb(u)->>'sees_test_data')::boolean, false))
              then 'PASS' else 'FAIL' end
  from user_profiles u
)
select ord, check_name, detail, status from checks order by ord;
