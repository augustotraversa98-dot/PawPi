// PawPi Sites for AI agents (directory search + one business's record), proven on real Postgres AS pawpi_app with
// NO identity in scope, exactly as /sitios.json, /sitio/<slug>/data.json and the /mcp tools run:
//   - only a LIVE site of a PUBLISHED provider is found (a draft site or draft provider never is);
//   - text matches the name, services, products, category; in_stock keeps only shops with that product in stock;
//   - prescription-only and inactive products never show; distance sorts and filters;
//   - the record has every branch with hours, products with "in stock" only when stock > 0.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import type { Sql } from 'postgres';
import { makeTestSql, resetDb, seedUser, seedProvider } from './db';

let raw: Sql;
let appSql: any;
let searchLiveSites: (p: any) => Promise<any[]>;
let parseSearchParams: (i: any) => any;
let loadPublicSite: (slug: string) => Promise<any>;
let siteToAgentJson: (m: any, url: string) => any;

const OWNER = { authUserId: 10, profileId: 10, username: 'biz_owner' };
const SHOP = 1; // live, published, Palermo
const VET = 2; // live, published, far away
const DRAFT_SITE = 3; // published provider, draft site
const DRAFT_PROVIDER = 4; // draft provider, live site

const search = async (input: any) => {
  const { params, error } = parseSearchParams(input);
  if (error) throw new Error(error);
  return searchLiveSites(params);
};

beforeAll(async () => {
  raw = makeTestSql();
  const url = new URL(inject('TEST_DATABASE_URL'));
  url.username = 'pawpi_app';
  url.password = 'pawpi_app';
  process.env.DATABASE_URL = url.toString();
  process.env.DATABASE_SSL = 'disable';
  appSql = (await import('@/app/api/utils/sql')).default;
  ({ searchLiveSites, parseSearchParams } = await import('@/lib/sites/search'));
  ({ loadPublicSite } = await import('@/lib/sites/load'));
  ({ siteToAgentJson } = await import('@/lib/sites/agentData'));
});

afterAll(async () => {
  await appSql.end?.();
  await raw.end();
});

afterEach(async () => {
  await resetDb(raw);
});

beforeEach(async () => {
  await seedUser(raw, OWNER);
  const providers: Array<[number, string, string, string, string]> = [
    [SHOP, 'pet-shop-palermo', 'Pet Shop Palermo', 'shop', 'published'],
    [VET, 'vet-cordoba', 'Veterinaria Córdoba', 'vet', 'published'],
    [DRAFT_SITE, 'hidden-site', 'Hidden Site Shop', 'shop', 'published'],
    [DRAFT_PROVIDER, 'hidden-provider', 'Hidden Provider Shop', 'shop', 'draft'],
  ];
  for (const [id, slug, name, type, status] of providers) {
    await seedProvider(raw, { providerId: id, ownerUserProfileId: OWNER.profileId, slug, status: status as any });
    await raw`update providers set name = ${name}, provider_type = ${type} where id = ${id}`;
    await raw`
      insert into provider_sites (provider_id, status, theme, published_at)
      values (${id}, ${id === DRAFT_SITE ? 'draft' : 'live'}, 'calido', now())
    `;
  }
  await raw`
    insert into provider_locations (provider_id, name, address, lat, lng, hours_json, phone) values
      (${SHOP}, 'Palermo', 'Thames 1000, CABA', -34.590, -58.430, '{"mon":"09:00-18:00"}', '+54 11 5000-0000'),
      (${SHOP}, 'Belgrano', 'Cabildo 2000, CABA', -34.560, -58.460, '{"sat":"10:00-14:00"}', null),
      (${VET}, 'Centro', 'San Martín 1, Córdoba', -31.420, -64.180, null, null),
      (${DRAFT_SITE}, null, 'x', -34.590, -58.430, null, null),
      (${DRAFT_PROVIDER}, null, 'x', -34.590, -58.430, null, null)
  `;
  await raw`
    insert into shop_products (provider_id, name, category, price_cents, stock_qty, is_rx, active) values
      (${SHOP}, 'Alimento perro adulto 15kg', 'food', 4500000, 3, false, true),
      (${SHOP}, 'Alimento gato 7kg', 'food', 3000000, 0, false, true),
      (${SHOP}, 'Antibiótico', 'meds', 100000, 5, true, true),
      (${SHOP}, 'Collar viejo', 'toys', 100000, 5, false, false),
      (${DRAFT_SITE}, 'Alimento perro', 'food', 100000, 9, false, true),
      (${DRAFT_PROVIDER}, 'Alimento perro', 'food', 100000, 9, false, true)
  `;
  await raw`
    insert into provider_services (provider_id, name, price_cents, active) values
      (${VET}, 'Vacuna antirrábica', 800000, true),
      (${VET}, 'Cirugía', 9000000, false)
  `;
});

describe('directory search', () => {
  it('finds only live sites of published providers', async () => {
    const rows = await search({});
    expect(rows.map((r) => r.slug).sort()).toEqual(['pet-shop-palermo', 'vet-cordoba']);
  });

  it('matches products, categories and services, never prescription-only or inactive ones', async () => {
    expect((await search({ q: 'alimento' })).map((r) => r.slug)).toEqual(['pet-shop-palermo']);
    expect((await search({ q: 'FOOD' })).map((r) => r.slug)).toEqual(['pet-shop-palermo']);
    expect((await search({ q: 'antirrábica' })).map((r) => r.slug)).toEqual(['vet-cordoba']);
    expect(await search({ q: 'Antibiótico' })).toEqual([]);
    expect(await search({ q: 'Collar' })).toEqual([]);
    expect(await search({ q: 'Cirugía' })).toEqual([]);
    const [shop] = await search({ q: 'alimento' });
    expect(shop.products.map((p: any) => [p.name, p.in_stock])).toEqual([
      ['Alimento perro adulto 15kg', true],
      ['Alimento gato 7kg', false],
    ]);
  });

  it('in_stock keeps only a product with stock > 0', async () => {
    expect((await search({ q: 'perro', in_stock: '1' })).map((r) => r.slug)).toEqual(['pet-shop-palermo']);
    expect(await search({ q: 'gato', in_stock: '1' })).toEqual([]);
    const [shop] = await search({ q: 'alimento', in_stock: '1' });
    expect(shop.products.map((p: any) => p.name)).toEqual(['Alimento perro adulto 15kg']);
  });

  it('sorts by the nearest branch and filters by radius and type', async () => {
    const near = await search({ lat: -34.6, lng: -58.43 });
    expect(near.map((r) => r.slug)).toEqual(['pet-shop-palermo', 'vet-cordoba']);
    expect(near[0].location_name).toBe('Palermo');
    expect(Number(near[0].distance_km)).toBeLessThan(2);
    expect((await search({ lat: -34.6, lng: -58.43, radius_km: 10 })).map((r) => r.slug)).toEqual(['pet-shop-palermo']);
    expect((await search({ type: 'vet' })).map((r) => r.slug)).toEqual(['vet-cordoba']);
  });

  it('takes % and _ literally', async () => {
    expect(await search({ q: '%' })).toEqual([]);
  });
});

describe("one business's record", () => {
  it('has every branch with hours, and "in stock" only when stock > 0', async () => {
    const model = await loadPublicSite('pet-shop-palermo');
    const biz = siteToAgentJson(model, 'https://www.pawpi.info/sitio/pet-shop-palermo');
    expect(biz.locations.map((l: any) => l.name)).toEqual(['Palermo', 'Belgrano']);
    expect(biz.locations[1].opening_hours).toEqual([{ day: 'sat', ranges: [{ opens: '10:00', closes: '14:00' }] }]);
    expect(biz.products.map((p: any) => [p.name, p.in_stock])).toEqual([
      ['Alimento perro adulto 15kg', true],
      ['Alimento gato 7kg', null],
    ]);
    expect(biz.schema_org.department).toHaveLength(1);
    expect(await loadPublicSite('hidden-site')).toBeNull();
    expect(await loadPublicSite('hidden-provider')).toBeNull();
  });
});

describe('free appointments', () => {
  // The first Wednesday at least 2 days ahead: "now" never drops its slots, and it stays inside free_on's 60 days.
  const WED = (() => {
    const d = new Date(Date.now() + 2 * 86400000);
    d.setUTCDate(d.getUTCDate() + ((3 - d.getUTCDay() + 7) % 7));
    return d.toISOString().slice(0, 10);
  })();
  let loadOpenSlots: (p: any[], o?: any) => Promise<Map<number, any>>;
  let makeDirectory: (d?: any) => any;

  beforeAll(async () => {
    ({ loadOpenSlots } = await import('@/lib/sites/openSlots'));
    ({ makeDirectory } = await import('@/app/api/utils/agentDirectory'));
  });

  beforeEach(async () => {
    await raw`update providers set time_zone = 'UTC' where id in (${SHOP}, ${VET}, ${DRAFT_SITE})`;
    // weekday 2 = Wednesday: the vet 09:00-10:00 in 30-min slots; the hidden draft site too.
    await raw`
      insert into provider_availability (provider_id, staff_user_id, capability, weekday, start_time, end_time, slot_minutes, active)
      values (${VET}, null, null, 2, '09:00', '10:00', 30, true), (${DRAFT_SITE}, null, null, 2, '09:00', '10:00', 30, true)
    `;
    // A business calendar block takes 09:00-09:30.
    await raw`
      insert into provider_calendar_entries (provider_id, kind, title, starts_at, ends_at)
      values (${VET}, 'block', 'Cerrado', ${WED + 'T09:00:00Z'}, ${WED + 'T09:30:00Z'})
    `;
  });

  it('reads windows minus taken time with no identity in scope', async () => {
    const open = await loadOpenSlots([{ id: VET, time_zone: 'UTC' }, { id: SHOP, time_zone: 'UTC' }], { dates: [WED] });
    expect(open.get(VET).slots).toEqual([{ start: `${WED}T09:30:00.000Z`, end: `${WED}T10:00:00.000Z` }]);
    expect(open.get(SHOP).slots).toEqual([]);
  });

  it('free_on finds only live businesses with a free slot that day', async () => {
    const directory = makeDirectory({ origin: 'https://www.pawpi.info' });
    const out = await directory.search({ free_on: WED });
    expect(out.results.map((r: any) => r.slug)).toEqual(['vet-cordoba']);
    expect(out.results[0].free_appointments.slots[0]).toMatchObject({ local_date: WED, local_time: '09:30' });
    expect((await directory.search({ free_on: WED, at_time: '09:00' })).results).toHaveLength(1);
    expect((await directory.search({ free_on: WED, part_of_day: 'afternoon' })).results).toEqual([]);
  });
});
