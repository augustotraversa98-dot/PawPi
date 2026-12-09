// Admin console night run, problems 2 and 3, through the REAL server entry (__create/index.ts): real middleware order,
// real password check (argon2), real session cookie read back by the real admin API, real Postgres as pawpi_app.
//
//   2. Signed out, the admin host must show NOTHING of the console: every console route answers without any console
//      string, and pages redirect to the admin sign-in.
//   3. The admin host has its own sign-in: email + password only; admins land on the console with a session the admin
//      API accepts; a non-admin gets "No access" and no session; failures are generic and rate limited; sign-up and
//      social sign-in are 404.

import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import type { Sql } from 'postgres';
import { randomUUID } from 'node:crypto';
import { hash } from 'argon2';
import { encode } from '@auth/core/jwt';
import { makeTestSql, resetDb, seedUser } from './db';

vi.mock('react-router-hono-server/node', () => ({
  createHonoServer: async ({ app }: { app: unknown }) => app,
}));
vi.mock('@/auth', async () => {
  // @ts-expect-error plain JS module
  const { default: CreateAuth } = await import('../../src/__create/@auth/create.js');
  return CreateAuth();
});

const SECRET = 'admin-console-signin-test-secret-0123456789';
const ADMIN = 'admin-console.pawpi.info';
const COOKIE_NAME = '__Secure-authjs.session-token';
// Generated per run; never a real credential.
const PASSWORD = `t-${randomUUID()}`;

let raw: Sql;
let app: any;

const call = (method: string, path: string, headers: Record<string, string> = {}, body?: string) =>
  app.request(
    `http://${ADMIN}${path}`,
    {
      method,
      headers: { host: ADMIN, 'x-forwarded-proto': 'https', 'x-real-ip': '203.0.113.7', ...headers },
      body,
      redirect: 'manual',
    },
    {},
  );

// The console's own copy (ModerationConsole / BusinessRequestsConsole / AdminConsoleNav), EN + ES.
const CONSOLE_STRINGS = [
  'Moderation queue',
  'Cola de moderación',
  'Actioned',
  'Accionados',
  'Dismissed',
  'Descartados',
  'Business requests',
  'Solicitudes de negocios',
  'Reported author',
  'Remove content',
];

async function signIn(email: string, password: string, callbackUrl = '/moderation') {
  const page = await call('GET', `/signin?lang=en&callbackUrl=${encodeURIComponent(callbackUrl)}`);
  const html = await page.text();
  const csrf = /name="csrf" value="([0-9a-f]+)"/.exec(html)![1];
  const csrfCookie = page.headers.getSetCookie().find((c: string) => c.startsWith('__Host-pawpi-admin-signin='))!.split(';')[0];
  return call(
    'POST',
    '/signin',
    {
      cookie: csrfCookie,
      'content-type': 'application/x-www-form-urlencoded',
      origin: `https://${ADMIN}`,
      'sec-fetch-site': 'same-origin',
    },
    new URLSearchParams({ csrf, callbackUrl, lang: 'en', email, password }).toString(),
  );
}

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
  // 1 = an ordinary account, 2 = an admin; both have an email + password.
  await seedUser(raw, { authUserId: 1, profileId: 1, username: 'owner', fullName: 'Owner' });
  await seedUser(raw, { authUserId: 2, profileId: 2, username: 'admin', fullName: 'Admin' });
  await raw`update user_profiles set is_admin = true where id = 2`;
  const pw = await hash(PASSWORD);
  for (const id of [1, 2]) {
    await raw`
      insert into auth_accounts ("userId", type, provider, "providerAccountId", password)
      values (${id}, 'credentials', 'credentials', ${String(id)}, ${pw})
    `;
  }
});

afterAll(async () => {
  await resetDb(raw);
  await raw.end();
  const sql = (await import('@/app/api/utils/sql')) as any;
  await sql.default.end?.();
  vi.unstubAllEnvs();
});

describe('problem 2: signed out, nothing of the console', () => {
  it.each(['/moderation', '/business-requests', '/moderation.data', '/__manifest', '/assets/x.js', '/'])(
    '%s answers with none of the console',
    async (path) => {
      const res = await call('GET', path);
      expect(res.status, path).not.toBe(200);
      const body = await res.text();
      for (const s of CONSOLE_STRINGS) expect(body, `${path}: ${s}`).not.toContain(s);
    },
  );

  it('a console page goes to the admin sign-in, not the business one', async () => {
    const res = await call('GET', '/moderation');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe('/signin?callbackUrl=%2Fmoderation');
  });
});

describe('problem 3: the admin sign-in', () => {
  it('serves the admin sign-in page: no create account, no Google / Apple, no app', async () => {
    const res = await call('GET', '/signin');
    expect(res.status).toBe(200);
    const html = await res.text();
    for (const s of ['Create account', 'Crear cuenta', 'Google', 'Apple', 'App Store', 'PawPi', 'signup']) {
      expect(html, s).not.toContain(s);
    }
    expect(res.headers.get('x-robots-tag')).toContain('noindex');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('an admin lands on the console, and the session works for the admin API', async () => {
    const res = await signIn('admin@example.com', PASSWORD, '/business-requests');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/business-requests');
    const session = res.headers.getSetCookie().find((c: string) => c.startsWith(`${COOKIE_NAME}=`))!;
    expect(session).toMatch(/SameSite=Lax/);
    expect(session).not.toMatch(/domain=/i);
    const cookie = session.split(';')[0];

    const api = await call('GET', '/api/admin/provider-claims', { cookie });
    expect(api.status).toBe(200);
    // and the guard now lets the console's page through (React Router is not mounted here: the gate's 404 is the
    // "served" signal — no redirect, no "No access")
    const page = await call('GET', '/moderation', { cookie });
    expect(page.status).not.toBe(302);
    expect(page.status).not.toBe(403);
  });

  it('a non-admin account gets "No access" and no session', async () => {
    const res = await signIn('owner@example.com', PASSWORD);
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('No access');
    expect(res.headers.getSetCookie().some((c: string) => c.startsWith(`${COOKIE_NAME}=ey`))).toBe(false);
  });

  it('a signed-in non-admin opening the console is shown "No access" and signed out of the admin host', async () => {
    const cookie = `${COOKIE_NAME}=${await encode({ token: { sub: '1' }, secret: SECRET, salt: COOKIE_NAME })}`;
    const res = await call('GET', '/moderation', { cookie });
    expect(res.status).toBe(403);
    expect(res.headers.getSetCookie().some((c: string) => c.startsWith(`${COOKIE_NAME}=;`))).toBe(true);
  });

  it('a wrong password and an unknown email get the same generic answer', async () => {
    const wrong = await signIn('admin@example.com', 'not-the-password');
    const unknown = await signIn('nobody@example.com', 'not-the-password');
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    const strip = (h: string) => h.replace(/value="[0-9a-f]{64}"/, '');
    expect(strip(await wrong.text())).toBe(strip(await unknown.text()));
  });

  it('locks out a sender after 10 attempts in 15 minutes (Postgres counter)', async () => {
    for (let i = 0; i < 10; i += 1) {
      expect((await signIn('admin@example.com', 'not-the-password')).status).toBe(401);
    }
    const blocked = await signIn('admin@example.com', PASSWORD);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.getSetCookie().some((c: string) => c.startsWith(`${COOKIE_NAME}=ey`))).toBe(false);
  }, 60_000);

  it.each([
    '/account/signin',
    '/account/signup',
    '/api/auth/providers',
    '/api/auth/signin/google',
    '/api/auth/callback/credentials-signup',
    '/api/auth/callback/credentials-signin',
  ])('%s is a 404 on the admin host', async (path) => {
    expect((await call('GET', path)).status).toBe(404);
  });
});
