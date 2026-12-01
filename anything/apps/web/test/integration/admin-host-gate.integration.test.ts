// The admin console host split, proven through the REAL server entry (__create/index.ts): real middleware order, real
// routes, real Auth.js handler and session cookie, real Postgres as pawpi_app. Only the Node listener bootstrap is stubbed.
//
// With ADMIN_CONSOLE_HOST set:
//   - the public host (www) answers 404 for /api/admin/* — even to a signed-in admin;
//   - the admin host serves /api/admin/* (200 to an admin, 403 to anyone else, 401 with no session) and 404s the rest;
//   - the session cookie Auth.js sets on the admin host is host-only (no Domain) and Lax.

import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import type { Sql } from 'postgres';
import { encode } from '@auth/core/jwt';
import { makeTestSql, resetDb, seedOwnerWithPet, seedUser } from './db';

vi.mock('react-router-hono-server/node', () => ({
  createHonoServer: async ({ app }: { app: unknown }) => app,
}));
vi.mock('@/auth', async () => {
  // @ts-expect-error plain JS module
  const { default: CreateAuth } = await import('../../src/__create/@auth/create.js');
  return CreateAuth();
});

const SECRET = 'admin-host-gate-test-secret-0123456789';
const WWW = 'www.pawpi.info';
const ADMIN = 'admin-console.pawpi.info';
const COOKIE_NAME = '__Secure-authjs.session-token';

let raw: Sql;
let app: any;

const call = (host: string, method: string, path: string, headers: Record<string, string> = {}, body?: string) =>
  app.request(
    `http://${host}${path}`,
    { method, headers: { host, 'x-forwarded-proto': 'https', ...headers }, body, redirect: 'manual' },
    {},
  );

const cookieFor = async (authUserId: number) =>
  `${COOKIE_NAME}=${await encode({ token: { sub: String(authUserId) }, secret: SECRET, salt: COOKIE_NAME })}`;

beforeAll(async () => {
  raw = makeTestSql();
  const url = new URL(inject('TEST_DATABASE_URL'));
  url.username = 'pawpi_app';
  url.password = 'pawpi_app';
  url.searchParams.set('sslmode', 'disable');
  vi.stubEnv('DATABASE_URL', url.toString());
  vi.stubEnv('DATABASE_SSL', 'disable');
  vi.stubEnv('AUTH_SECRET', SECRET);
  vi.stubEnv('ADMIN_CONSOLE_HOST', ADMIN);
  app = (await import('../../__create/index')).default;
}, 60_000);

beforeEach(async () => {
  await resetDb(raw);
  // 1 = an ordinary owner, 2 = an admin.
  await seedOwnerWithPet(raw, { authUserId: 1, profileId: 1, username: 'owner', fullName: 'Owner', petId: 1, petName: 'Rex' });
  await seedUser(raw, { authUserId: 2, profileId: 2, username: 'admin', fullName: 'Admin' });
  await raw`update user_profiles set is_admin = true where id = 2`;
});

afterAll(async () => {
  await resetDb(raw);
  await raw.end();
  const sql = (await import('@/app/api/utils/sql')) as any;
  await sql.default.end?.();
  vi.unstubAllEnvs();
});

const ADMIN_API = ['/api/admin/reports', '/api/admin/provider-claims', '/api/admin/moderation-summary'];

describe('the public host', () => {
  it.each(ADMIN_API)('answers 404 for %s, even to a signed-in admin', async (path) => {
    for (const authUserId of [2, 1]) {
      const res = await call(WWW, 'GET', path, { cookie: await cookieFor(authUserId) });
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'not_found' });
    }
  });

  it('answers 404 for the decision and action endpoints (POST)', async () => {
    const headers = { cookie: await cookieFor(2), 'content-type': 'application/json', origin: `https://${WWW}`, 'sec-fetch-site': 'same-origin' };
    for (const path of ['/api/admin/provider-claims/1/decision', '/api/admin/reports/1/action']) {
      const res = await call(WWW, 'POST', path, headers, JSON.stringify({ decision: 'approve', action: 'dismiss' }));
      expect(res.status).toBe(404);
    }
  });

  it('answers 404 for the console pages, old and new', async () => {
    for (const path of ['/admin/moderation', '/moderation', '/business-requests']) {
      expect((await call(WWW, 'GET', path)).status, path).toBe(404);
    }
  });

  it('forwards the old alert-email link only while ADMIN_LEGACY_REDIRECT_UNTIL is ahead, and nothing else', async () => {
    expect((await call(WWW, 'GET', '/admin/moderation')).status).toBe(404);

    vi.stubEnv('ADMIN_LEGACY_REDIRECT_UNTIL', '2099-01-01');
    const res = await call(WWW, 'GET', '/admin/moderation?next=https://evil.example');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`https://${ADMIN}/moderation`);
    expect((await call(WWW, 'GET', '/api/admin/reports', { cookie: await cookieFor(2) })).status).toBe(404);
    expect((await call(WWW, 'GET', '/moderation')).status).toBe(404);

    vi.stubEnv('ADMIN_LEGACY_REDIRECT_UNTIL', '2000-01-01');
    expect((await call(WWW, 'GET', '/admin/moderation')).status).toBe(404);
    vi.stubEnv('ADMIN_LEGACY_REDIRECT_UNTIL', '');
  });

  it('still serves the public API', async () => {
    const res = await call(WWW, 'GET', '/api/auth/providers');
    expect(res.status).toBe(200);
    expect(res.headers.get('x-robots-tag')).toBeNull();
  });
});

describe('the admin host', () => {
  it('serves the admin API to an admin', async () => {
    const res = await call(ADMIN, 'GET', '/api/admin/provider-claims', { cookie: await cookieFor(2) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ claims: [] });
  });

  it('answers 403 to a signed-in non-admin, with no data', async () => {
    for (const path of ADMIN_API.filter((p) => !p.endsWith('moderation-summary'))) {
      const res = await call(ADMIN, 'GET', path, { cookie: await cookieFor(1) });
      expect(res.status, path).toBe(403);
      expect(Object.keys(await res.json())).toEqual(['error']);
    }
  });

  it('answers 401 with no session', async () => {
    for (const path of ADMIN_API) {
      expect((await call(ADMIN, 'GET', path)).status, path).toBe(401);
    }
  });

  it('serves nothing of the public site or the mobile API', async () => {
    for (const path of ['/api/pets', '/api/posts', '/api/user-profile', '/api/auth/token', '/privacy', '/provider']) {
      expect((await call(ADMIN, 'GET', path, { cookie: await cookieFor(2) })).status, path).toBe(404);
    }
  });

  it('marks every response noindex and answers with the strict CSP', async () => {
    const res = await call(ADMIN, 'GET', '/api/admin/reports', { cookie: await cookieFor(2) });
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
    const nf = await call(ADMIN, 'GET', '/privacy');
    expect(nf.headers.get('x-robots-tag')).toContain('noindex');
  });

  it('sends the bare host to the moderation queue and robots.txt disallows everything', async () => {
    const root = await call(ADMIN, 'GET', '/');
    expect(root.status).toBe(302);
    expect(root.headers.get('location')).toBe('/moderation');
    expect(await (await call(ADMIN, 'GET', '/robots.txt')).text()).toBe('User-agent: *\nDisallow: /\n');
  });

  it('issues host-only Lax cookies (no Domain), while www keeps its own settings', async () => {
    const cookies = async (host: string) =>
      (await call(host, 'GET', '/api/auth/csrf')).headers.getSetCookie();

    const onAdmin = await cookies(ADMIN);
    expect(onAdmin.length).toBeGreaterThan(0);
    for (const c of onAdmin) {
      expect(c).not.toMatch(/;\s*domain=/i);
      expect(c).toMatch(/;\s*samesite=lax/i);
      expect(c).toMatch(/;\s*secure/i);
    }

    const onWww = await cookies(WWW);
    for (const c of onWww) {
      expect(c).not.toMatch(/;\s*domain=/i);
      expect(c).toMatch(/;\s*samesite=none/i);
    }
  });
});
