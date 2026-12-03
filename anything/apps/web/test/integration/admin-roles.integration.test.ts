// Step E of the admin console night run: roles (0168, docs/admin-console-roles.md), through the REAL server entry and real
// Postgres. Every admin endpoint checks its own permission server-side; the audit log is owners-only down to its RLS
// policy; a legacy admin (is_admin, no admin_role) is an owner; report alerts reach owners and moderators.

import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import postgres from 'postgres';
import type { Sql } from 'postgres';
import { encode } from '@auth/core/jwt';
import { makeTestSql, resetDb, seedOwnerWithPet, seedPost, seedUser } from './db';

vi.mock('react-router-hono-server/node', () => ({
  createHonoServer: async ({ app }: { app: unknown }) => app,
}));
vi.mock('@/auth', async () => {
  // @ts-expect-error plain JS module
  const { default: CreateAuth } = await import('../../src/__create/@auth/create.js');
  return CreateAuth();
});

const SECRET = 'admin-roles-test-secret-0123456789';
const HOST = 'admin-console.pawpi.info';
const COOKIE_NAME = '__Secure-authjs.session-token';

const USER = 1;
const LEGACY_ADMIN = 2; // is_admin = true, no admin_role → owner
const MODERATOR = 3;
const SUPPORT = 4;
const OWNER = 5;

let raw: Sql;
let asApp: Sql;
let app: any;

const call = async (who: number | null, method: string, path: string, body?: unknown) =>
  app.request(
    `http://${HOST}${path}`,
    {
      method,
      headers: {
        host: HOST,
        'x-forwarded-proto': 'https',
        origin: `https://${HOST}`,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
        ...(who == null
          ? {}
          : { cookie: `${COOKIE_NAME}=${await encode({ token: { sub: String(who) }, secret: SECRET, salt: COOKIE_NAME })}` }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
    },
    {},
  );

beforeAll(async () => {
  raw = makeTestSql();
  const url = new URL(inject('TEST_DATABASE_URL'));
  asApp = postgres({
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
  url.searchParams.set('sslmode', 'disable');
  vi.stubEnv('DATABASE_URL', url.toString());
  vi.stubEnv('DATABASE_SSL', 'disable');
  vi.stubEnv('AUTH_SECRET', SECRET);
  vi.stubEnv('ADMIN_CONSOLE_HOST', HOST);
  app = (await import('../../__create/index')).default;
}, 60_000);

beforeEach(async () => {
  await resetDb(raw);
  await seedOwnerWithPet(raw, { authUserId: USER, profileId: USER, username: 'user', fullName: 'User', petId: 1, petName: 'Rex' });
  for (const [id, name] of [
    [LEGACY_ADMIN, 'legacy'],
    [MODERATOR, 'mod'],
    [SUPPORT, 'support'],
    [OWNER, 'owner'],
  ] as const) {
    await seedUser(raw, { authUserId: id, profileId: id, username: name, fullName: name });
  }
  await raw`update user_profiles set is_admin = true where id = ${LEGACY_ADMIN}`;
  await raw`update user_profiles set admin_role = 'moderator' where id = ${MODERATOR}`;
  await raw`update user_profiles set admin_role = 'support' where id = ${SUPPORT}`;
  await raw`update user_profiles set admin_role = 'owner' where id = ${OWNER}`;
  await seedPost(raw, { postId: 50, userId: USER, petId: 1 });
  await raw`insert into content_reports (id, reporter_user_id, target_type, target_id, reason) values (70, ${SUPPORT}, 'post', 50, 'spam')`;
  await raw`insert into providers (id, owner_user_profile_id, provider_type, name, slug, status) values (900, ${USER}, 'vet', 'Clinic', 'clinic', 'published')`;
  await raw`insert into provider_claims (id, provider_id, claimant_user_profile_id, status) values (80, 900, ${USER}, 'pending')`;
  await raw`select app_admin_audit_record('signin_failure', null, null, '{}'::jsonb, null)`;
});

afterAll(async () => {
  await resetDb(raw);
  await raw.end();
  await asApp.end();
  const sql = (await import('@/app/api/utils/sql')) as any;
  await sql.default.end?.();
  vi.unstubAllEnvs();
});

const READS = {
  reports: '/api/admin/reports',
  claims: '/api/admin/provider-claims',
  overview: '/api/admin/overview',
  users: '/api/admin/users?q=us',
  audit: '/api/admin/audit-log',
} as const;

const EXPECTED: Record<number, Record<keyof typeof READS, number>> = {
  [OWNER]: { reports: 200, claims: 200, overview: 200, users: 200, audit: 200 },
  [LEGACY_ADMIN]: { reports: 200, claims: 200, overview: 200, users: 200, audit: 200 },
  [MODERATOR]: { reports: 200, claims: 403, overview: 200, users: 200, audit: 403 },
  [SUPPORT]: { reports: 403, claims: 200, overview: 200, users: 200, audit: 403 },
  [USER]: { reports: 403, claims: 403, overview: 403, users: 403, audit: 403 },
};

describe('every read endpoint checks its permission', () => {
  for (const [who, expected] of Object.entries(EXPECTED)) {
    it(`account ${who}`, async () => {
      for (const [name, path] of Object.entries(READS)) {
        const res = await call(Number(who), 'GET', path);
        expect(res.status, `${who} ${name}`).toBe(expected[name as keyof typeof READS]);
      }
    });
  }
});

describe('actions', () => {
  it('support cannot act on a report; a moderator can', async () => {
    expect((await call(SUPPORT, 'POST', '/api/admin/reports/70/action', { action: 'dismiss' })).status).toBe(403);
    expect((await call(MODERATOR, 'POST', '/api/admin/reports/70/action', { action: 'dismiss' })).status).toBe(200);
  });

  it('a moderator cannot decide a business request; support can', async () => {
    expect((await call(MODERATOR, 'POST', '/api/admin/provider-claims/80/decision', { decision: 'reject' })).status).toBe(403);
    expect((await call(SUPPORT, 'POST', '/api/admin/provider-claims/80/decision', { decision: 'reject' })).status).toBe(200);
  });

  it('the actions above are in the audit log under the right actor', async () => {
    await call(MODERATOR, 'POST', '/api/admin/reports/70/action', { action: 'dismiss' });
    await call(SUPPORT, 'POST', '/api/admin/provider-claims/80/decision', { decision: 'reject' });
    const rows = await raw`select actor_user_id, action from admin_audit_log where action <> 'signin_failure' order by id`;
    expect(rows).toEqual([
      { actor_user_id: MODERATOR, action: 'report_dismiss' },
      { actor_user_id: SUPPORT, action: 'claim_reject' },
    ]);
  });
});

describe('GET /api/admin/me', () => {
  it('reports the role and its permissions', async () => {
    const me = async (who: number) => (await call(who, 'GET', '/api/admin/me')).json();
    expect(await me(MODERATOR)).toEqual({ role: 'moderator', permissions: ['overview.read', 'users.read', 'reports.read', 'reports.act'] });
    expect((await me(LEGACY_ADMIN)).role).toBe('owner');
    expect((await me(SUPPORT)).permissions).not.toContain('audit.read');
    expect((await call(USER, 'GET', '/api/admin/me')).status).toBe(403);
  });
});

describe('the database agrees', () => {
  const as = (who: number, q: (tx: any) => Promise<any>) =>
    asApp.begin(async (tx) => {
      await tx`select set_config('app.current_user_id', ${String(who)}, true)`;
      return q(tx);
    });

  it('app_is_admin() is true for every role and the legacy flag, false otherwise', async () => {
    for (const who of [OWNER, LEGACY_ADMIN, MODERATOR, SUPPORT]) {
      expect((await as(who, (tx) => tx`select app_is_admin() as a`))[0].a, String(who)).toBe(true);
    }
    expect((await as(USER, (tx) => tx`select app_is_admin() as a`))[0].a).toBe(false);
  });

  it('the audit log rows are visible to owners only (RLS)', async () => {
    const count = async (who: number) => (await as(who, (tx) => tx`select count(*)::int as n from admin_audit_log`))[0].n;
    expect(await count(OWNER)).toBe(1);
    expect(await count(LEGACY_ADMIN)).toBe(1);
    expect(await count(MODERATOR)).toBe(0);
    expect(await count(SUPPORT)).toBe(0);
  });

  it('report alerts go to owners and moderators, not support', async () => {
    const ids = (await raw`select user_id from app_admin_recipients() order by user_id`).map((r) => r.user_id);
    expect(ids).toEqual([LEGACY_ADMIN, MODERATOR, OWNER]);
  });

  it("report alerts never go to the directory's system account (role 'admin' since 0124)", async () => {
    await seedUser(raw, { authUserId: 2147000001, profileId: 2147000001, username: 'pawpi_directory', fullName: null });
    await raw`update user_profiles set role = 'admin' where id = 2147000001`;
    const ids = (await raw`select user_id from app_admin_recipients() order by user_id`).map((r) => r.user_id);
    expect(ids).toEqual([LEGACY_ADMIN, MODERATOR, OWNER]);
  });

  it('an unknown role is refused by the column check', async () => {
    await expect(raw`update user_profiles set admin_role = 'superuser' where id = ${USER}`).rejects.toThrow(/admin_role_chk/);
  });
});
