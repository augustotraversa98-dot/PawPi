// Tats (2026-12-09): owners search "dog food in stock near me" by talking; shops keep stock, brands and prices.
//
// Proven through the ACTUAL wrapped handlers AS pawpi_app on real Postgres with 0184 applied:
//  - a shop admin saves brand + species through the product routes; an outsider cannot;
//  - GET /api/shop/products/search returns only active, in-stock products of published, non-demo shops, nearest first,
//    filtered by kind (EN/ES words in category or name), species (untagged = any pet), brand and free text;
//  - it records one anonymous demand signal (category 'shop', filter keys only — never the typed words);
//  - it still answers (without brand / species) when the 0184 columns are missing.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { inject } from 'vitest';
import type { Sql } from 'postgres';
import {
  makeTestSql, resetDb, seedCapability, seedLocation, seedProvider, seedShopProduct, seedStaff, seedUser,
} from './db';

const authState = vi.hoisted(() => ({ session: null as any }));
vi.mock('@/auth', () => ({ auth: async () => authState.session }));

type Handler = (request: Request, ctx?: any) => Promise<Response>;
let raw: Sql;
let appSql: any;
let searchGET: Handler;
let productsPOST: Handler;
let productPATCH: Handler;

const ADMIN = { authUserId: 10, profileId: 10, username: 'shopadmin' };
const OWNER = { authUserId: 20, profileId: 20, username: 'ana' };
const NEAR = 100; // ~1 km from the owner
const FAR = 101; // ~30 km away
const DRAFT = 102; // not published
const HOME = { lat: -34.6, lng: -58.4 };

const as = (u: { authUserId: number }) => {
  authState.session = { user: { id: u.authUserId, email: 'x@example.com', name: 'x' } };
};
const search = async (qs: string) => {
  const res = await searchGET(new Request(`http://localhost/api/shop/products/search?${qs}`));
  return { status: res.status, body: await res.json() };
};

beforeAll(async () => {
  raw = makeTestSql();
  const url = new URL(inject('TEST_DATABASE_URL'));
  url.username = 'pawpi_app';
  url.password = 'pawpi_app';
  process.env.DATABASE_URL = url.toString();
  process.env.DATABASE_SSL = 'disable';
  appSql = (await import('@/app/api/utils/sql')).default;
  searchGET = (await import('@/app/api/shop/products/search/route')).GET as Handler;
  productsPOST = (await import('@/app/api/providers/[id]/shop-products/route')).POST as Handler;
  productPATCH = (await import('@/app/api/providers/[id]/shop-products/[productId]/route')).PATCH as Handler;
});

afterAll(async () => {
  await appSql.end?.();
  await raw.end();
});

afterEach(async () => {
  await resetDb(raw);
  authState.session = null;
});

beforeEach(async () => {
  await seedUser(raw, ADMIN);
  await seedUser(raw, OWNER);
  for (const [id, status, lat] of [[NEAR, 'published', -34.609], [FAR, 'published', -34.87], [DRAFT, 'draft', -34.601]] as const) {
    await seedProvider(raw, { providerId: id, ownerUserProfileId: ADMIN.profileId, slug: `shop-${id}`, status });
    await seedStaff(raw, { providerId: id, userProfileId: ADMIN.profileId, role: 'owner', status: 'active' });
    await seedCapability(raw, { providerId: id, capability: 'shop' });
    await seedLocation(raw, { locationId: id, providerId: id, lat, lng: HOME.lng });
  }
  // NEAR: dog kibble (in stock), cat food (sold out), a toy, untagged "Alimento balanceado" (any pet).
  await seedShopProduct(raw, { productId: 1, providerId: NEAR, name: 'Adult Kibble 15kg', priceCents: 900000, stockQty: 4, category: 'Food' });
  await seedShopProduct(raw, { productId: 2, providerId: NEAR, name: 'Cat Food 3kg', priceCents: 300000, stockQty: 0, category: 'Food' });
  await seedShopProduct(raw, { productId: 3, providerId: NEAR, name: 'Squeaky ball', priceCents: 50000, stockQty: 9, category: 'Juguetes' });
  await seedShopProduct(raw, { productId: 4, providerId: NEAR, name: 'Alimento balanceado 20kg', priceCents: 800000, stockQty: 2 });
  // FAR: the same dog food, cheaper. DRAFT: dog food nobody may see.
  await seedShopProduct(raw, { productId: 5, providerId: FAR, name: 'Adult Kibble 15kg', priceCents: 700000, stockQty: 1, category: 'Food' });
  await seedShopProduct(raw, { productId: 6, providerId: DRAFT, name: 'Adult Kibble 15kg', priceCents: 100, stockQty: 50, category: 'Food' });
  await raw`update shop_products set brand = 'Royal Canin', species = array['dog']::text[] where id in (1, 5, 6)`;
  await raw`update shop_products set species = array['cat']::text[] where id = 2`;
  await raw`select setval(pg_get_serial_sequence('shop_products', 'id'), 1000)`;
});

describe('shop admin saves brand + species', () => {
  it('POST and PATCH store them; an outsider cannot change them', async () => {
    as(ADMIN);
    const created = await productsPOST(new Request(`http://localhost/api/providers/${NEAR}/shop-products`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Arena sanitaria', price_cents: 1000, stock_qty: 3, brand: '  Cat  Clean ', species: ['cat'] }),
    }), { params: { id: String(NEAR) } });
    expect(created.status).toBe(201);
    const { product } = await created.json();
    expect(product).toMatchObject({ brand: 'Cat Clean', species: ['cat'] });

    const patched = await productPATCH(new Request('http://localhost/x', {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ brand: '' }),
    }), { params: { id: String(NEAR), productId: String(product.id) } });
    expect(patched.status).toBe(200);
    expect((await patched.json()).product).toMatchObject({ brand: null, species: ['cat'] });

    const bad = await productPATCH(new Request('http://localhost/x', {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ species: ['dragon'] }),
    }), { params: { id: String(NEAR), productId: String(product.id) } });
    expect(bad.status).toBe(400);

    as(OWNER);
    const denied = await productPATCH(new Request('http://localhost/x', {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ brand: 'Fake' }),
    }), { params: { id: String(NEAR), productId: String(product.id) } });
    expect(denied.status).toBeGreaterThanOrEqual(400);
    const [row] = await raw`select brand from shop_products where id = ${product.id}`;
    expect(row.brand).toBeNull();
  });
});

describe('GET /api/shop/products/search', () => {
  it('401 without a session, 400 with nothing to search for', async () => {
    expect((await search('kind=food')).status).toBe(401);
    as(OWNER);
    expect((await search('q=where+can+i+buy')).status).toBe(400);
  });

  it('dog food in stock near me: nearest first, sold-out / cat-only / draft left out, untagged food included', async () => {
    as(OWNER);
    const { status, body } = await search(`kind=food&species=dog&lat=${HOME.lat}&lng=${HOME.lng}`);
    expect(status).toBe(200);
    expect(body.items.map((i: any) => i.id)).toEqual([4, 1, 5]);
    const first = body.items.find((i: any) => i.id === 1);
    expect(first).toMatchObject({ brand: 'Royal Canin', species: ['dog'], stock_qty: 4, shop: { id: NEAR, slug: 'shop-100' } });
    expect(first.shop.distance_km).toBeLessThan(2);
    expect(typeof first.stock_updated_at).toBe('string');
  });

  it('radius keeps only nearby shops; cheapest sort without geo', async () => {
    as(OWNER);
    const near = await search(`kind=food&species=dog&lat=${HOME.lat}&lng=${HOME.lng}&radius=5`);
    expect(near.body.items.map((i: any) => i.shop.id)).not.toContain(FAR);
    const cheap = await search('brand=royal%20canin');
    expect(cheap.body.items.map((i: any) => i.id)).toEqual([5, 1]);
  });

  it('matches Spanish words and free text across name, brand and category', async () => {
    as(OWNER);
    expect((await search('kind=toys')).body.items.map((i: any) => i.id)).toEqual([3]);
    expect((await search('q=quiero%20royal%20canin%20adult')).body.items.map((i: any) => i.id).sort()).toEqual([1, 5]);
    expect((await search('q=balanceado')).body.items.map((i: any) => i.id)).toEqual([4]);
  });

  it('records one anonymous demand signal with filter keys only', async () => {
    as(OWNER);
    await search(`kind=food&species=dog&q=adult&lat=${HOME.lat}&lng=${HOME.lng}&area=Palermo&platform=ios`);
    const rows = await raw`select category, area, filters, result_bucket, platform from demand_signals`;
    expect(rows).toEqual([{
      category: 'shop', area: 'palermo', platform: 'ios', result_bucket: '1-2',
      filters: ['in_stock', 'kind_food', 'near_me', 'species_dog', 'text_query'],
    }]);
  });

  it('still answers before 0184 (columns missing): no brand, every species matches', async () => {
    as(OWNER);
    await raw`alter table shop_products rename column brand to brand_0184`;
    await raw`alter table shop_products rename column species to species_0184`;
    await raw`alter table shop_products rename column stock_updated_at to stock_updated_at_0184`;
    try {
      const { status, body } = await search('kind=food&species=cat');
      expect(status).toBe(200);
      expect(body.items.map((i: any) => i.id).sort()).toEqual([1, 4, 5]);
      expect(body.items[0].brand).toBeNull();
    } finally {
      await raw`alter table shop_products rename column brand_0184 to brand`;
      await raw`alter table shop_products rename column species_0184 to species`;
      await raw`alter table shop_products rename column stock_updated_at_0184 to stock_updated_at`;
    }
  });
});
