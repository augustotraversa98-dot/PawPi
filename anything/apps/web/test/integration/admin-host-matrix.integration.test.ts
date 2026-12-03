// Step A of the admin console night run: the host split through the REAL server entry, with the gate switched ON and OFF
// at runtime (every check reads ADMIN_CONSOLE_HOST per request, so flipping the variable is the whole switch).
//
//   - www: the admin API is a 404 with the gate ON (even for an admin) and works as before with it OFF;
//   - www: the public API answers a signed-out visitor, an ordinary user and a business user the same way in both states;
//   - the admin host: only the console, its sign-in, the session endpoints and the admin API; nothing of the public API.
// (React Router is not mounted in this harness, so the page-level table lives in adminHostMatrix.test.js.)

import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import type { Sql } from 'postgres';
import { encode } from '@auth/core/jwt';
import { makeTestSql, resetDb, seedOwnerWithPet, seedProviderWithStaff, seedUser } from './db';

vi.mock('react-router-hono-server/node', () => ({
  createHonoServer: async ({ app }: { app: unknown }) => app,
}));
vi.mock('@/auth', async () => {
  // @ts-expect-error plain JS module
  const { default: CreateAuth } = await import('../../src/__create/@auth/create.js');
  return CreateAuth();
});

const SECRET = 'admin-host-matrix-test-secret-0123456789';
const WWW = 'www.pawpi.info';
const ADMIN = 'admin-console.pawpi.info';
const COOKIE_NAME = '__Secure-authjs.session-token';

let raw: Sql;
let app: any;

const call = (host: string, path: string, cookie?: string) =>
  app.request(
    `http://${host}${path}`,
    { method: 'GET', headers: { host, 'x-forwarded-proto': 'https', ...(cookie ? { cookie } : {}) }, redirect: 'manual' },
    {},
  );

const cookieFor = async (authUserId: number) =>
  `${COOKIE_NAME}=${await encode({ token: { sub: String(authUserId) }, secret: SECRET, salt: COOKIE_NAME })}`;

// auth id → who: 1 an ordinary owner, 2 an admin, 3 a business user (staff of provider 10).
const OWNER = 1;
const ADMIN_USER = 2;
const BUSINESS = 3;

const gate = (on: boolean) => vi.stubEnv('ADMIN_CONSOLE_HOST', on ? ADMIN : '');

beforeAll(async () => {
  raw = makeTestSql();
  const url = new URL(inject('TEST_DATABASE_URL'));
  url.username = 'pawpi_app';
  url.password = 'pawpi_app';
  url.searchParams.set('sslmode', 'disable');
  vi.stubEnv('DATABASE_URL', url.toString());
  vi.stubEnv('DATABASE_SSL', 'disable');
  vi.stubEnv('AUTH_SECRET', SECRET);
  gate(true);
  app = (await import('../../__create/index')).default;
}, 60_000);

beforeEach(async () => {
  await resetDb(raw);
  await seedOwnerWithPet(raw, { authUserId: OWNER, profileId: 1, username: 'owner', fullName: 'Owner', petId: 1, petName: 'Rex' });
  await seedUser(raw, { authUserId: ADMIN_USER, profileId: 2, username: 'admin', fullName: 'Admin' });
  await raw`update user_profiles set is_admin = true where id = 2`;
  await seedUser(raw, { authUserId: BUSINESS, profileId: 3, username: 'vet', fullName: 'Vet' });
  await seedProviderWithStaff(raw, { providerId: 10, ownerUserProfileId: 3, staffUserProfileId: 3, slug: 'happy-paws', staffRole: 'owner' });
});

afterAll(async () => {
  await resetDb(raw);
  await raw.end();
  const sql = (await import('@/app/api/utils/sql')) as any;
  await sql.default.end?.();
  vi.unstubAllEnvs();
});

describe.each([
  ['ON', true],
  ['OFF', false],
])('gate %s — www, the public API is unaffected', (_label, on) => {
  beforeEach(() => gate(on as boolean));

  it('a signed-out visitor: auth endpoints answer, private routes 401', async () => {
    expect((await call(WWW, '/api/auth/providers')).status).toBe(200);
    expect((await call(WWW, '/api/auth/csrf')).status).toBe(200);
    expect((await call(WWW, '/api/user-profile')).status).toBe(401);
  });

  it('an ordinary user reads their own profile', async () => {
    const res = await call(WWW, '/api/user-profile', await cookieFor(OWNER));
    expect(res.status).toBe(200);
  });

  it('a business user reads their business list (the panel works)', async () => {
    const res = await call(WWW, '/api/providers', await cookieFor(BUSINESS));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.providers.map((p: { id: number }) => p.id)).toEqual([10]);
  });

  it('no public answer carries the admin-only noindex header', async () => {
    const res = await call(WWW, '/api/providers', await cookieFor(BUSINESS));
    expect(res.headers.get('x-robots-tag')).toBeNull();
  });
});

describe('the admin API on www', () => {
  it('gate ON: 404 for everyone, the admin included', async () => {
    gate(true);
    for (const who of [ADMIN_USER, OWNER, BUSINESS]) {
      expect((await call(WWW, '/api/admin/reports', await cookieFor(who))).status, String(who)).toBe(404);
    }
  });

  it('gate OFF: works as before (admin 200, others 403, signed out 401)', async () => {
    gate(false);
    expect((await call(WWW, '/api/admin/reports', await cookieFor(ADMIN_USER))).status).toBe(200);
    expect((await call(WWW, '/api/admin/reports', await cookieFor(BUSINESS))).status).toBe(403);
    expect((await call(WWW, '/api/admin/reports')).status).toBe(401);
  });
});

describe('gate ON — the admin host serves only the console', () => {
  beforeEach(() => gate(true));

  it('the admin API answers there', async () => {
    expect((await call(ADMIN, '/api/admin/reports', await cookieFor(ADMIN_USER))).status).toBe(200);
    expect((await call(ADMIN, '/api/admin/reports', await cookieFor(BUSINESS))).status).toBe(403);
  });

  it('the public API does not exist there, for anyone', async () => {
    for (const path of ['/api/user-profile', '/api/providers', '/api/pets', '/api/posts', '/api/auth/providers', '/api/auth/token']) {
      for (const who of [ADMIN_USER, BUSINESS]) {
        expect((await call(ADMIN, path, await cookieFor(who))).status, `${who} ${path}`).toBe(404);
      }
    }
  });

  it('the sign-in and the session endpoints are there', async () => {
    expect((await call(ADMIN, '/signin')).status).toBe(200);
    expect((await call(ADMIN, '/api/auth/session')).status).toBe(200);
    expect((await call(ADMIN, '/api/auth/csrf')).status).toBe(200);
  });
});
