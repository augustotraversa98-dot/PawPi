// Test-data viewers (0191) — the owner's own testing accounts (user_profiles.sees_test_data) see the clearly-marked
// test businesses (is_demo + external_source 'pawpi_test') on the global surfaces; every other account still sees none
// of them, and nobody sees plain demo providers (0111). Run as the REAL handlers against the embedded DB AS pawpi_app.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, inject, vi } from 'vitest';
import postgres, { type Sql } from 'postgres';
import {
  makeTestSql,
  resetDb,
  seedUser,
  seedProvider,
  seedCapability,
  seedAdoptableListing,
} from './db';

const authState = vi.hoisted(() => ({ session: null as any }));
vi.mock('@/auth', () => ({ auth: async () => authState.session }));

const REAL_VIEWER = { authUserId: 1, profileId: 1, username: 'viewer' };
const TESTER = { authUserId: 2, profileId: 2, username: 'tester' };
const OWNER = { authUserId: 10, profileId: 10, username: 'kappa_owner' };
const REAL_PROVIDER = 200;
const DEMO_PROVIDER = 201;
const TEST_PROVIDER = 202;

let raw: Sql;
let app: Sql;
let appSql: any;
let searchGET: (r: Request) => Promise<Response>;
let providersDiscoverGET: (r: Request) => Promise<Response>;
let adoptionGET: (r: Request) => Promise<Response>;

const req = (path: string) => new Request(`http://localhost${path}`);

beforeAll(async () => {
  raw = makeTestSql();
  const url = new URL(inject('TEST_DATABASE_URL'));
  app = postgres({
    host: url.hostname,
    port: Number(url.port),
    database: url.pathname.replace(/^\//, ''),
    username: 'pawpi_app',
    password: 'pawpi_app',
    max: 1,
    onnotice: () => {},
  });
  url.username = 'pawpi_app';
  url.password = 'pawpi_app';
  process.env.DATABASE_URL = url.toString();
  process.env.DATABASE_SSL = 'disable';
  appSql = (await import('@/app/api/utils/sql')).default;
  searchGET = (await import('@/app/api/search/route')).GET as any;
  providersDiscoverGET = (await import('@/app/api/providers/discover/route')).GET as any;
  adoptionGET = (await import('@/app/api/adoption/listings/route')).GET as any;
});

afterAll(async () => {
  await appSql.end?.();
  await app.end();
  await raw.end();
});

afterEach(async () => {
  await resetDb(raw);
  authState.session = null;
});

beforeEach(async () => {
  for (const u of [REAL_VIEWER, TESTER, OWNER]) await seedUser(raw, u);
  await raw`update user_profiles set sees_test_data = true where id = ${TESTER.profileId}`;

  await seedProvider(raw, { providerId: REAL_PROVIDER, ownerUserProfileId: OWNER.profileId, slug: 'kappa-real', status: 'published' });
  await seedProvider(raw, { providerId: DEMO_PROVIDER, ownerUserProfileId: OWNER.profileId, slug: 'kappa-demo', status: 'published' });
  await seedProvider(raw, { providerId: TEST_PROVIDER, ownerUserProfileId: OWNER.profileId, slug: 'prueba-kappa', status: 'published' });
  await raw`update providers set name = 'Kappa Real' where id = ${REAL_PROVIDER}`;
  await raw`update providers set name = 'Kappa Demo', is_demo = true where id = ${DEMO_PROVIDER}`;
  await raw`update providers set name = 'Kappa (prueba)', is_demo = true, external_source = 'pawpi_test', external_id = 'kappa'
            where id = ${TEST_PROVIDER}`;
  for (const id of [REAL_PROVIDER, DEMO_PROVIDER, TEST_PROVIDER]) {
    await seedCapability(raw, { providerId: id, capability: 'adoption' });
    await seedAdoptableListing(raw, { listingId: 2000 + id, providerId: id, name: `Kappa Pup ${id}`, status: 'available' });
  }
});

async function json(r: Response) {
  expect(r.status).toBe(200);
  return r.json();
}

const as = (u: { authUserId: number }) => {
  authState.session = { user: { id: String(u.authUserId) } };
};

async function visible(): Promise<{ search: number[]; discover: number[]; adoption: number[] }> {
  const { providers } = await json(await searchGET(req('/api/search?q=kappa')));
  const rows = await json(await providersDiscoverGET(req('/api/providers/discover')));
  const list = Array.isArray(rows) ? rows : rows.providers ?? rows.results ?? [];
  const body = await json(await adoptionGET(req('/api/adoption/listings')));
  const listings = Array.isArray(body) ? body : body.listings ?? body.results ?? [];
  return {
    search: providers.map((p: any) => p.id),
    discover: list.map((p: any) => p.id),
    adoption: listings.map((l: any) => l.provider_id),
  };
}

describe('test-data viewers (0191)', () => {
  it('a regular account sees the real business only', async () => {
    as(REAL_VIEWER);
    const v = await visible();
    for (const ids of [v.search, v.discover, v.adoption]) {
      expect(ids).toContain(REAL_PROVIDER);
      expect(ids).not.toContain(TEST_PROVIDER);
      expect(ids).not.toContain(DEMO_PROVIDER);
    }
  });

  it('a testing account also sees the marked test business, never plain demo ones', async () => {
    as(TESTER);
    const v = await visible();
    for (const ids of [v.search, v.discover, v.adoption]) {
      expect(ids).toContain(REAL_PROVIDER);
      expect(ids).toContain(TEST_PROVIDER);
      expect(ids).not.toContain(DEMO_PROVIDER);
    }
  });
});
