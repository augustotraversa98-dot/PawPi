// Step C of the admin console night run: the admin audit log (0166), through the REAL server entry and real Postgres.
//
//   - every admin action writes one row: report hide / remove / dismiss / ban, business request approve / reject;
//   - every admin-host sign-in attempt writes one row: success, failure, no access (never the email);
//   - the log is append-only for the app role (no INSERT / UPDATE / DELETE / TRUNCATE) and readable by admins only;
//   - app_admin_audit_record refuses an admin action from a non-admin and metadata with personal-data keys;
//   - GET /api/admin/audit-log: admin-only, newest first, filters by action and actor, pages with `before`.

import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import postgres from 'postgres';
import type { Sql } from 'postgres';
import { randomUUID } from 'node:crypto';
import { hash } from 'argon2';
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

const SECRET = 'admin-audit-log-test-secret-0123456789';
const ADMIN_HOST = 'admin-console.pawpi.info';
const COOKIE_NAME = '__Secure-authjs.session-token';
const PASSWORD = `t-${randomUUID()}`;
const DIRECTORY_ID = 2147000001;

// auth id = profile id: 1 owner (author of the reported post), 2 admin, 3 reporter / claimant.
const OWNER = 1;
const ADMIN = 2;
const REPORTER = 3;

let raw: Sql;
let asApp: Sql;
let app: any;

const call = (method: string, path: string, { cookie, body }: { cookie?: string; body?: unknown } = {}) =>
  app.request(
    `http://${ADMIN_HOST}${path}`,
    {
      method,
      headers: {
        host: ADMIN_HOST,
        'x-forwarded-proto': 'https',
        'x-real-ip': '203.0.113.9',
        origin: `https://${ADMIN_HOST}`,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
        ...(cookie ? { cookie } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
    },
    {},
  );

const cookieFor = async (authUserId: number) =>
  `${COOKIE_NAME}=${await encode({ token: { sub: String(authUserId) }, secret: SECRET, salt: COOKIE_NAME })}`;

async function signIn(email: string, password: string) {
  const page = await call('GET', '/signin?lang=en');
  const html = await page.text();
  const csrf = /name="csrf" value="([0-9a-f]+)"/.exec(html)![1];
  const csrfCookie = page.headers.getSetCookie().find((c: string) => c.startsWith('__Host-pawpi-admin-signin='))!.split(';')[0];
  return app.request(
    `http://${ADMIN_HOST}/signin`,
    {
      method: 'POST',
      headers: {
        host: ADMIN_HOST,
        'x-forwarded-proto': 'https',
        'x-real-ip': '203.0.113.9',
        origin: `https://${ADMIN_HOST}`,
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/x-www-form-urlencoded',
        cookie: csrfCookie,
      },
      body: new URLSearchParams({ csrf, callbackUrl: '/moderation', lang: 'en', email, password }).toString(),
      redirect: 'manual',
    },
    {},
  );
}

const rows = () => raw`select actor_user_id, action, target_type, target_id, metadata from admin_audit_log order by id`;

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
  vi.stubEnv('ADMIN_CONSOLE_HOST', ADMIN_HOST);
  app = (await import('../../__create/index')).default;
}, 60_000);

beforeEach(async () => {
  await resetDb(raw);
  await seedOwnerWithPet(raw, { authUserId: OWNER, profileId: OWNER, username: 'owner', fullName: 'Owner', petId: 1, petName: 'Rex' });
  await seedUser(raw, { authUserId: ADMIN, profileId: ADMIN, username: 'admin', fullName: 'Admin' });
  await raw`update user_profiles set is_admin = true where id = ${ADMIN}`;
  await seedUser(raw, { authUserId: REPORTER, profileId: REPORTER, username: 'reporter', fullName: 'Reporter' });
  const pw = await hash(PASSWORD);
  for (const id of [OWNER, ADMIN]) {
    await raw`insert into auth_accounts ("userId", type, provider, "providerAccountId", password)
              values (${id}, 'credentials', 'credentials', ${String(id)}, ${pw})`;
  }
  await seedPost(raw, { postId: 50, userId: OWNER, petId: 1 });
  await seedPost(raw, { postId: 51, userId: OWNER, petId: 1 });
  await raw`insert into content_reports (id, reporter_user_id, target_type, target_id, reason)
            values (70, ${REPORTER}, 'post', 50, 'spam'), (71, ${REPORTER}, 'post', 51, 'spam'), (72, ${REPORTER}, 'post', 51, 'other')`;
  // a directory listing + two pending "this is my business" requests on two listings
  await raw`insert into auth_users (id, name, email) values (${DIRECTORY_ID}, 'PawPi Directory', 'directory@example.com')`;
  await raw`insert into user_profiles (id, auth_user_id, username, onboarding_completed) values (${DIRECTORY_ID}, ${DIRECTORY_ID}, 'pawpi_directory', true)`;
  for (const id of [1000, 1001]) {
    await raw`insert into providers (id, owner_user_profile_id, provider_type, name, slug, status, source, external_source, external_id, claim_status)
              values (${id}, ${DIRECTORY_ID}, 'vet', ${'Clinic ' + id}, ${'clinic-' + id}, 'published', 'serpapi_gmaps', 'serpapi_gmaps', ${'ext_' + id}, 'unclaimed')`;
  }
  await raw`insert into provider_claims (id, provider_id, claimant_user_profile_id, status)
            values (80, 1000, ${REPORTER}, 'pending'), (81, 1001, ${REPORTER}, 'pending')`;
});

afterAll(async () => {
  await resetDb(raw);
  await raw.end();
  await asApp.end();
  const sql = (await import('@/app/api/utils/sql')) as any;
  await sql.default.end?.();
  vi.unstubAllEnvs();
});

describe('every admin action writes one row', () => {
  it('report remove, dismiss and remove+ban', async () => {
    const admin = await cookieFor(ADMIN);
    expect((await call('POST', '/api/admin/reports/70/action', { cookie: admin, body: { action: 'remove' } })).status).toBe(200);
    expect((await call('POST', '/api/admin/reports/72/action', { cookie: admin, body: { action: 'dismiss' } })).status).toBe(200);
    expect((await call('POST', '/api/admin/reports/71/action', { cookie: admin, body: { action: 'hide', ban: true } })).status).toBe(200);
    expect(await rows()).toEqual([
      { actor_user_id: ADMIN, action: 'report_remove', target_type: 'report', target_id: '70', metadata: { ban: false, decision: 'remove' } },
      { actor_user_id: ADMIN, action: 'report_dismiss', target_type: 'report', target_id: '72', metadata: { ban: false, decision: 'dismiss' } },
      { actor_user_id: ADMIN, action: 'report_ban', target_type: 'report', target_id: '71', metadata: { ban: true, decision: 'hide' } },
    ]);

    // A ban kills the banned author's already-issued session too (post 51's author = OWNER), not
    // just future sign-ins — otherwise a banned user's existing token keeps working for weeks.
    const [banned] = await raw`select token_invalidated_at from auth_users where id = ${OWNER}`;
    expect(banned.token_invalidated_at).not.toBeNull();
  });

  it('business request approve and reject (the note itself is never logged)', async () => {
    const admin = await cookieFor(ADMIN);
    expect((await call('POST', '/api/admin/provider-claims/80/decision', { cookie: admin, body: { decision: 'approve', note: 'called the clinic' } })).status).toBe(200);
    expect((await call('POST', '/api/admin/provider-claims/81/decision', { cookie: admin, body: { decision: 'reject' } })).status).toBe(200);
    const log = await rows();
    expect(log).toEqual([
      { actor_user_id: ADMIN, action: 'claim_approve', target_type: 'provider_claim', target_id: '80', metadata: { provider_id: 1000, with_note: true } },
      { actor_user_id: ADMIN, action: 'claim_reject', target_type: 'provider_claim', target_id: '81', metadata: { provider_id: 1001, with_note: false } },
    ]);
    expect(JSON.stringify(log)).not.toContain('called the clinic');
  });

  it('a refused action (not an admin) writes nothing', async () => {
    const res = await call('POST', '/api/admin/reports/70/action', { cookie: await cookieFor(OWNER), body: { action: 'remove' } });
    expect(res.status).toBe(403);
    expect(await rows()).toEqual([]);
  });
});

describe('every admin-host sign-in attempt writes one row, without the email', () => {
  it('success, failure, no access', async () => {
    expect((await signIn('admin@example.com', PASSWORD)).status).toBe(303);
    expect((await signIn('admin@example.com', 'wrong-password')).status).toBe(401);
    expect((await signIn('nobody@example.com', 'wrong-password')).status).toBe(401);
    expect((await signIn('owner@example.com', PASSWORD)).status).toBe(403);
    const log = await rows();
    expect(log.map((r) => [r.action, r.actor_user_id])).toEqual([
      ['signin_success', ADMIN],
      ['signin_failure', null],
      ['signin_failure', null],
      ['signin_no_access', OWNER],
    ]);
    expect(JSON.stringify(log)).not.toMatch(/example\.com/);
  });
});

describe('the table: append-only, admins read', () => {
  beforeEach(async () => {
    await raw`select app_admin_audit_record('signin_failure', null, null, '{}'::jsonb, null)`;
  });

  it('pawpi_app cannot insert, update, delete or truncate', async () => {
    await expect(asApp`insert into admin_audit_log (action) values ('signin_failure')`).rejects.toThrow(/permission denied/);
    await expect(asApp`update admin_audit_log set action = 'signin_success'`).rejects.toThrow(/permission denied/);
    await expect(asApp`delete from admin_audit_log`).rejects.toThrow(/permission denied/);
    await expect(asApp`truncate admin_audit_log`).rejects.toThrow(/permission denied/);
  });

  it('only an admin identity reads rows', async () => {
    const readAs = (profileId: number | null) =>
      asApp.begin(async (tx) => {
        if (profileId != null) await tx`select set_config('app.current_user_id', ${String(profileId)}, true)`;
        return tx`select count(*)::int as n from admin_audit_log`;
      });
    expect((await readAs(ADMIN))[0].n).toBe(1);
    expect((await readAs(OWNER))[0].n).toBe(0);
    expect((await readAs(null))[0].n).toBe(0);
  });

  it('the writer refuses an admin action from a non-admin, and personal-data metadata', async () => {
    const asUser = (profileId: number, q: (tx: any) => Promise<unknown>) =>
      asApp.begin(async (tx) => {
        await tx`select set_config('app.current_user_id', ${String(profileId)}, true)`;
        return q(tx);
      });
    await expect(
      asUser(OWNER, (tx) => tx`select app_admin_audit_record('report_remove', 'report', 1, '{}'::jsonb, null)`),
    ).rejects.toThrow(/not an admin/);
    await expect(
      asUser(ADMIN, (tx) => tx`select app_admin_audit_record('report_remove', 'report', 1, '{"email":"x@example.com"}'::jsonb, null)`),
    ).rejects.toThrow(/not allowed/);
    await expect(
      asUser(ADMIN, (tx) => tx`select app_admin_audit_record('report_remove', 'report', 1, '{"reason":{"nested":1}}'::jsonb, null)`),
    ).rejects.toThrow(/not allowed/);
    await expect(
      asUser(ADMIN, (tx) => tx`select app_admin_audit_record('drop_everything', null, null, '{}'::jsonb, null)`),
    ).rejects.toThrow(/admin_audit_log_action_chk/);
    // an admin action is always recorded as the caller, whatever actor is passed
    await asUser(ADMIN, (tx) => tx`select app_admin_audit_record('report_dismiss', 'report', 9, '{}'::jsonb, ${OWNER})`);
    const [last] = await raw`select actor_user_id from admin_audit_log order by id desc limit 1`;
    expect(last.actor_user_id).toBe(ADMIN);
  });
});

describe('GET /api/admin/audit-log', () => {
  it('admin-only', async () => {
    expect((await call('GET', '/api/admin/audit-log')).status).toBe(401);
    expect((await call('GET', '/api/admin/audit-log', { cookie: await cookieFor(OWNER) })).status).toBe(403);
    expect((await call('GET', '/api/admin/audit-log', { cookie: await cookieFor(ADMIN) })).status).toBe(200);
  });

  it('newest first, filtered by action and actor, paged with before', async () => {
    const admin = await cookieFor(ADMIN);
    await call('POST', '/api/admin/reports/70/action', { cookie: admin, body: { action: 'remove' } });
    await call('POST', '/api/admin/reports/72/action', { cookie: admin, body: { action: 'dismiss' } });
    await signIn('nobody@example.com', 'wrong-password');

    const all = await (await call('GET', '/api/admin/audit-log', { cookie: admin })).json();
    expect(all.entries.map((e: any) => e.action)).toEqual(['signin_failure', 'report_dismiss', 'report_remove']);
    expect(all.entries[1].actor).toEqual({ id: ADMIN, username: 'admin' });
    expect(all.entries[0].actor).toBeNull();
    expect(all.next_before).toBeNull();

    const byAction = await (await call('GET', '/api/admin/audit-log?action=report_remove', { cookie: admin })).json();
    expect(byAction.entries.map((e: any) => e.target_id)).toEqual([70]);

    const byActor = await (await call('GET', '/api/admin/audit-log?actor=%40Admin', { cookie: admin })).json();
    expect(byActor.entries).toHaveLength(2);

    const page1 = await (await call('GET', '/api/admin/audit-log?limit=2', { cookie: admin })).json();
    expect(page1.entries).toHaveLength(2);
    const page2 = await (await call('GET', `/api/admin/audit-log?limit=2&before=${page1.next_before}`, { cookie: admin })).json();
    expect(page2.entries.map((e: any) => e.action)).toEqual(['report_remove']);
    expect(page2.next_before).toBeNull();
  });
});
