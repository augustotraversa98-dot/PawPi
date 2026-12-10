// Migration 0184 — shop_products brand, species, stock_updated_at, proven on real Postgres.
//
//  - brand / species are writable by the shop's admin as pawpi_app (RLS from 0037 unchanged) and CHECK-validated.
//  - stock_updated_at is set on insert and moves only when stock_qty changes (not on a price or name edit).
//  - verify_0184.sql reads PASS on every row, and its key rows can FAIL.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import postgres from 'postgres';
import type { Sql } from 'postgres';
import { makeTestSql, resetDb, seedCapability, seedProvider, seedShopProduct, seedStaff, seedUser } from './db';
import { MIGRATIONS_DIR } from './migrate';

let raw: Sql;
let app: Sql;

const ADMIN = { authUserId: 1, profileId: 1, username: 'shopadmin' };
const OWNER = { authUserId: 2, profileId: 2, username: 'petowner' };
const SHOP = 7001;
const P1 = 8001;

function asApp<T>(userId: number | null, fn: (tx: Sql) => Promise<T>): Promise<T> {
  return app.begin(async (tx) => {
    await tx`select set_config('app.current_user_id', ${userId === null ? '' : String(userId)}, true)`;
    return fn(tx as unknown as Sql);
  }) as Promise<T>;
}

beforeAll(() => {
  raw = makeTestSql();
  const url = new URL(inject('TEST_DATABASE_URL'));
  app = postgres({
    host: url.hostname, port: Number(url.port),
    database: url.pathname.replace(/^\//, ''),
    username: 'pawpi_app', password: 'pawpi_app', max: 1, onnotice: () => {},
  });
});
afterAll(async () => { await app.end(); await raw.end(); });
afterEach(async () => { await resetDb(raw); });

beforeEach(async () => {
  await seedUser(raw, ADMIN);
  await seedUser(raw, OWNER);
  await seedProvider(raw, { providerId: SHOP, ownerUserProfileId: ADMIN.profileId, slug: 'shop-0184', status: 'published' });
  await seedStaff(raw, { providerId: SHOP, userProfileId: ADMIN.profileId, role: 'owner', status: 'active' });
  await seedCapability(raw, { providerId: SHOP, capability: 'shop' });
  await seedShopProduct(raw, { productId: P1, providerId: SHOP, priceCents: 5000, stockQty: 3 });
});

describe('0184 columns', () => {
  it('the shop admin sets brand + species as pawpi_app; an owner can read them', async () => {
    await asApp(ADMIN.profileId, (tx) =>
      tx`update shop_products set brand = 'Royal Canin', species = array['dog']::text[] where id = ${P1}`);
    const [row] = await asApp(OWNER.profileId, (tx) =>
      tx`select brand, species from shop_products where id = ${P1}`);
    expect(row).toEqual({ brand: 'Royal Canin', species: ['dog'] });
  });

  it('an outsider cannot change them (RLS from 0037 still holds)', async () => {
    const res = await asApp(OWNER.profileId, (tx) =>
      tx`update shop_products set brand = 'Fake' where id = ${P1} returning id`);
    expect(res).toHaveLength(0);
  });

  it('refuses an unknown species key and a padded or over-long brand', async () => {
    await expect(raw`update shop_products set species = array['dragon']::text[] where id = ${P1}`).rejects.toThrow(/species_check/);
    await expect(raw`update shop_products set brand = ' Acme' where id = ${P1}`).rejects.toThrow(/brand_check/);
    await expect(raw`update shop_products set brand = ${'x'.repeat(81)} where id = ${P1}`).rejects.toThrow(/brand_check/);
  });

  it('defaults species to empty (any pet) and fills stock_updated_at on insert', async () => {
    const [row] = await raw`select species, stock_updated_at from shop_products where id = ${P1}`;
    expect(row.species).toEqual([]);
    expect(row.stock_updated_at).toBeInstanceOf(Date);
  });

  it('stock_updated_at moves when stock_qty changes, not on other edits', async () => {
    await raw`update shop_products set stock_updated_at = '2020-01-01T00:00:00Z' where id = ${P1}`;
    await raw`update shop_products set price_cents = 6000, name = 'Renamed' where id = ${P1}`;
    let [row] = await raw`select stock_updated_at from shop_products where id = ${P1}`;
    expect(row.stock_updated_at.toISOString()).toBe('2020-01-01T00:00:00.000Z');

    await raw`update shop_products set stock_qty = stock_qty where id = ${P1}`;
    [row] = await raw`select stock_updated_at from shop_products where id = ${P1}`;
    expect(row.stock_updated_at.toISOString()).toBe('2020-01-01T00:00:00.000Z');

    await raw`update shop_products set stock_qty = 9 where id = ${P1}`;
    [row] = await raw`select stock_updated_at from shop_products where id = ${P1}`;
    expect(row.stock_updated_at.getTime()).toBeGreaterThan(Date.parse('2025-01-01'));
  });
});

describe('verify_0184.sql', () => {
  const verifySql = readFileSync(join(MIGRATIONS_DIR, '..', 'verify_0184.sql'), 'utf8');
  type Row = { ord: number; check_name: string; detail: string; status: string };
  async function run(setup: string[]): Promise<Row[]> {
    const ROLLBACK = new Error('rollback');
    let rows: Row[] = [];
    await raw.begin(async (tx) => {
      for (const stmt of setup) await tx.unsafe(stmt);
      rows = await tx.unsafe<Row[]>(verifySql);
      throw ROLLBACK;
    }).catch((e) => { if (e !== ROLLBACK) throw e; });
    return rows;
  }
  const status = (rows: Row[], ord: number) => rows.find((r) => r.ord === ord)?.status;

  it('every row reads PASS', async () => {
    const rows = await run([]);
    expect(rows).toHaveLength(7);
    const failing = rows.filter((r) => r.status !== 'PASS').map((r) => `${r.ord} ${r.check_name} -> ${r.detail}`);
    expect(failing, `rows not PASS:\n${failing.join('\n')}`).toEqual([]);
  });

  it('reads FAIL (not an error) on every row before 0184 is applied', async () => {
    const rows = await run([
      'drop trigger shop_products_stock_touch on shop_products',
      'drop function app_shop_products_stock_touch()',
      'drop index idx_shop_products_in_stock',
      'alter table shop_products drop column stock_updated_at, drop column species, drop column brand',
    ]);
    expect(rows.map((r) => r.status)).toEqual(Array(7).fill('FAIL'));
  });

  it('row 7 FAILs when PUBLIC can execute the trigger function', async () => {
    expect(status(await run(['grant execute on function app_shop_products_stock_touch() to public']), 7)).toBe('FAIL');
  });
});
