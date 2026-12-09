-- 0184_shop_product_search.sql
-- Applied through the approval-gated DB migration workflow (db-migrate.yml). Verify: supabase/verify_0184.sql (every row PASS).
--
-- WHY. Tats: owners should find "dog food in stock near me" by asking, and later AI assistants should read the same
-- facts from a shop's PawPi site. shop_products (0037/0077) already holds price, currency, stock_qty and a free-text
-- category. What a search (and an agent) still cannot answer:
--   • which BRAND a product is ("Royal Canin near me"),
--   • which PETS it is for ("cat litter", "comida para perro"),
--   • how FRESH the stock number is ("in stock" from a count nobody touched in 6 months is not "available now").
--
-- WHAT. Additive only, on the existing table (no new table, so RLS is unchanged: a published shop's active products
-- stay readable by any signed-in user, only the shop's admins write — 0037):
--   1. shop_products.brand            text, nullable, 1–80 chars after trimming.
--   2. shop_products.species          text[] NOT NULL DEFAULT '{}', each key one of the 0178 pet species
--                                     (dog, cat, bird, horse, reptile, small_mammal, fish, other). Empty = any pet.
--   3. shop_products.stock_updated_at timestamptz: when stock_qty last changed. Back-filled from updated_at, then kept
--                                     by a BEFORE trigger on INSERT and on UPDATE OF stock_qty (also catches the
--                                     payment layer's decrement/restock in app_adjust_order_stock).
--   4. Partial index for the search: active, in-stock rows per shop.
--
-- The app reads these columns defensively (to_jsonb / undefined_column fallback), so code and SQL can ship in either
-- order. The trigger function is SECURITY INVOKER (it only sets NEW fields); EXECUTE is closed to PUBLIC per TEMPLATE §2.
--
-- ROLLBACK.
--   drop trigger if exists shop_products_stock_touch on shop_products;
--   drop function if exists app_shop_products_stock_touch();
--   drop index if exists idx_shop_products_in_stock;
--   alter table shop_products drop column if exists stock_updated_at, drop column if exists species,
--     drop column if exists brand;
-- RUN AS postgres.

alter table shop_products add column if not exists brand text;
alter table shop_products add column if not exists species text[] not null default '{}';
alter table shop_products add column if not exists stock_updated_at timestamptz;

update shop_products set stock_updated_at = coalesce(updated_at, created_at, now()) where stock_updated_at is null;
alter table shop_products alter column stock_updated_at set default now();
alter table shop_products alter column stock_updated_at set not null;

alter table shop_products drop constraint if exists shop_products_brand_check;
alter table shop_products add constraint shop_products_brand_check
  check (brand is null or (brand = btrim(brand) and length(brand) between 1 and 80));

alter table shop_products drop constraint if exists shop_products_species_check;
alter table shop_products add constraint shop_products_species_check
  check (
    cardinality(species) <= 8
    and species <@ array['dog', 'cat', 'bird', 'horse', 'reptile', 'small_mammal', 'fish', 'other']::text[]
  );

-- The search reads "active products of a shop with stock > 0"; keep that set small and indexed.
create index if not exists idx_shop_products_in_stock
  on shop_products (provider_id)
  where active and stock_qty > 0;

create or replace function app_shop_products_stock_touch()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' or new.stock_qty is distinct from old.stock_qty then
    new.stock_updated_at := now();
  end if;
  return new;
end;
$$;

revoke execute on function app_shop_products_stock_touch() from public;
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function app_shop_products_stock_touch() from %I', r);
    end if;
  end loop;
end
$$;
grant execute on function app_shop_products_stock_touch() to pawpi_app;

drop trigger if exists shop_products_stock_touch on shop_products;
create trigger shop_products_stock_touch
  before insert or update of stock_qty on shop_products
  for each row execute function app_shop_products_stock_touch();

comment on column shop_products.brand is 'Product brand as the shop types it (0184). Searchable; shown on the shop site.';
comment on column shop_products.species is 'Which pets the product is for, 0178 species keys (0184). Empty = any pet.';
comment on column shop_products.stock_updated_at is 'When stock_qty last changed (0184, trigger-maintained). Freshness of "in stock".';
