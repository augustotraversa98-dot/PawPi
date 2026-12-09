-- Verification for migration 0184 (product search: shop_products brand, species, stock_updated_at + trigger).
-- Read-only. Run AFTER applying 0184 (the approval-gated workflow runs it for you). EVERY row should read PASS (7 rows).
-- Before 0184 is applied, rows 1-7 read FAIL (nothing errors), so the workflow knows it still has to apply it.
with
cols as (
  select column_name, data_type, is_nullable, column_default
  from information_schema.columns
  where table_schema = 'public' and table_name = 'shop_products'
    and column_name in ('brand', 'species', 'stock_updated_at')
),
fn as (
  select p.oid, p.prosecdef, p.proconfig
  from pg_proc p
  where p.oid = to_regprocedure('public.app_shop_products_stock_touch()')
),
checks as (
  select 1 as ord, 'shop_products.brand exists (text, nullable)' as check_name,
         coalesce((select data_type || ' nullable=' || is_nullable from cols where column_name = 'brand'), 'missing') as detail,
         case when exists (select 1 from cols where column_name = 'brand' and data_type = 'text' and is_nullable = 'YES')
              then 'PASS' else 'FAIL' end as status

  union all
  select 2, 'shop_products.species exists (text[], NOT NULL, default empty)',
         coalesce((select data_type || ' nullable=' || is_nullable || ' default=' || coalesce(column_default, '') from cols where column_name = 'species'), 'missing'),
         case when exists (select 1 from cols where column_name = 'species' and data_type = 'ARRAY' and is_nullable = 'NO'
                           and column_default like '''{}''%')
              then 'PASS' else 'FAIL' end

  union all
  select 3, 'shop_products.stock_updated_at exists (timestamptz, NOT NULL)',
         coalesce((select data_type || ' nullable=' || is_nullable from cols where column_name = 'stock_updated_at'), 'missing'),
         case when exists (select 1 from cols where column_name = 'stock_updated_at'
                           and data_type = 'timestamp with time zone' and is_nullable = 'NO')
              then 'PASS' else 'FAIL' end

  union all
  select 4, 'brand + species CHECK constraints exist',
         (select count(*)::text || ' / 2' from pg_constraint
           where conrelid = to_regclass('public.shop_products')
             and conname in ('shop_products_brand_check', 'shop_products_species_check')),
         case when (select count(*) from pg_constraint
                     where conrelid = to_regclass('public.shop_products')
                       and conname in ('shop_products_brand_check', 'shop_products_species_check')) = 2
              then 'PASS' else 'FAIL' end

  union all
  select 5, 'partial index idx_shop_products_in_stock exists',
         coalesce((select indexdef from pg_indexes where schemaname = 'public' and indexname = 'idx_shop_products_in_stock'), 'missing'),
         case when exists (select 1 from pg_indexes where schemaname = 'public' and indexname = 'idx_shop_products_in_stock')
              then 'PASS' else 'FAIL' end

  union all
  select 6, 'trigger shop_products_stock_touch is on shop_products (SECURITY INVOKER function)',
         coalesce((select 'definer=' || prosecdef::text from fn), 'missing'),
         case when exists (select 1 from fn where not prosecdef)
               and exists (select 1 from pg_trigger t
                           where t.tgrelid = to_regclass('public.shop_products')
                             and t.tgname = 'shop_products_stock_touch' and not t.tgisinternal)
              then 'PASS' else 'FAIL' end

  union all
  select 7, 'trigger function: pawpi_app can execute, PUBLIC / anon / authenticated cannot',
         coalesce((select 'pawpi_app=' || has_function_privilege('pawpi_app', oid, 'execute')::text from fn), 'missing'),
         case when exists (select 1 from fn where has_function_privilege('pawpi_app', oid, 'execute'))
               and not exists (
                 select 1 from fn, unnest(array['anon', 'authenticated']) r
                 where case when exists (select 1 from pg_roles where rolname = r)
                            then has_function_privilege(r, fn.oid, 'execute') else false end)
               and not exists (
                 select 1 from fn, pg_proc pp, aclexplode(coalesce(pp.proacl, acldefault('f', pp.proowner))) a
                 where pp.oid = fn.oid and a.grantee = 0 and a.privilege_type = 'EXECUTE')
              then 'PASS' else 'FAIL' end
)
select ord, check_name, detail, status from checks order by ord;
