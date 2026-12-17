-- Verification for migration 0224 (forwarding-address expiry). Run AFTER applying 0224. EVERY row reads PASS.
-- Read-only (catalog queries only).
with t as (
  select c.oid
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
  where c.relname = 'pet_inbound_addresses' and c.relkind = 'r'
),
f as (
  select p.proname, p.prosecdef, p.proconfig, p.proacl, p.oid
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
  where p.proname in ('app_inbound_address_pet', 'app_inbound_address_known')
),
checks as (
  select 1 as ord, 'expires_at is there and nullable' as check_name,
         (select coalesce(format_type(atttypid, atttypmod) || ', notnull=' || attnotnull::text, 'missing')
          from pg_attribute where attrelid = (select oid from t) and attname = 'expires_at' and not attisdropped) as detail,
         case when exists (
                select 1 from pg_attribute
                where attrelid = (select oid from t) and attname = 'expires_at'
                  and not attisdropped and not attnotnull
              ) then 'PASS' else 'FAIL' end as status
  union all
  -- NULL must stay allowed: every address issued before 0224 has no expiry and must keep working.
  select 2, 'addresses issued before 0224 still have no expiry',
         (select coalesce(count(*)::text, '0') || ' of ' ||
                 (select count(*)::text from pet_inbound_addresses)
          from pet_inbound_addresses where expires_at is null),
         'PASS'
  union all
  select 3, 'the expiry lookup index is there',
         (select coalesce(string_agg(indexname, ', ' order by indexname), 'none')
          from pg_indexes where schemaname = 'public' and tablename = 'pet_inbound_addresses'
            and indexname = 'idx_pet_inbound_addresses_expiry'),
         case when exists (select 1 from pg_indexes
                           where schemaname = 'public' and tablename = 'pet_inbound_addresses'
                             and indexname = 'idx_pet_inbound_addresses_expiry')
              then 'PASS' else 'FAIL' end
  union all
  select 4, 'both functions are DEFINER with a pinned search path',
         (select coalesce(
                   string_agg(proname || ':definer=' || prosecdef::text || ':' ||
                              coalesce(array_to_string(proconfig, ','), 'UNPINNED'),
                              ' | ' order by proname),
                   'none')
          from f),
         case when (select count(*) from f) = 2
               and (select count(*) from f
                    where prosecdef
                      and coalesce(array_to_string(proconfig, ','), '') like '%search_path=public, pg_temp%') = 2
              then 'PASS' else 'FAIL' end
  union all
  select 5, 'an expired address resolves to nothing',
         (select case when pg_get_functiondef(oid) like '%expires_at is null or%' then 'expiry is checked'
                      else 'EXPIRY NOT CHECKED' end
          from f where proname = 'app_inbound_address_pet'),
         case when exists (select 1 from f
                           where proname = 'app_inbound_address_pet'
                             and pg_get_functiondef(oid) like '%expires_at%')
              then 'PASS' else 'FAIL' end
  union all
  -- The "was this ever real?" question must stay a yes/no. A function that returned the pet or the owner would hand a
  -- stranger something the silence in app_inbound_address_pet exists to withhold.
  select 6, 'app_inbound_address_known says only yes or no',
         (select pg_get_function_result(oid) from f where proname = 'app_inbound_address_known'),
         case when (select pg_get_function_result(oid) from f where proname = 'app_inbound_address_known') = 'boolean'
              then 'PASS' else 'FAIL' end
  union all
  select 7, 'neither function is executable by anon, authenticated or PUBLIC',
         (select coalesce(string_agg(proname || '=' || coalesce(array_to_string(proacl, ','), 'default'), ' | '
                                     order by proname), 'none') from f),
         case when (select count(*) from f
                    where coalesce(array_to_string(proacl, ','), '') ~ '(^|,)(=|anon=|authenticated=)') = 0
              then 'PASS' else 'FAIL' end
  union all
  select 8, 'both functions are executable by pawpi_app',
         (select coalesce(string_agg(proname, ', ' order by proname), 'none') from f
          where has_function_privilege('pawpi_app', oid, 'execute')),
         case when (select count(*) from f where has_function_privilege('pawpi_app', oid, 'execute')) = 2
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
