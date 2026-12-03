// Step D of the admin console night run: Overview (counts) and Users (account metadata), through the REAL server entry
// and real Postgres (0167). Admin-only; numbers are right; the email is a search input that never comes back; no names,
// content, pets or health data in any answer; directory and demo accounts are not counted as people.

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

const SECRET = 'admin-overview-users-test-secret-0123456789';
const ADMIN_HOST = 'admin-console.pawpi.info';
const COOKIE_NAME = '__Secure-authjs.session-token';
const DIRECTORY_ID = 2147000001;

const OWNER = 1; // owner of pet "Rex", with posts; reported twice
const ADMIN = 2;
const NEWBIE = 3; // joined 2 days ago, seen in the app yesterday
const OLDIE = 4; // joined 60 days ago, banned
const DEMO = 5; // a demo account: never counted

let raw: Sql;
let asApp: Sql;
let app: any;

const call = (path: string, cookie?: string) =>
  app.request(
    `http://${ADMIN_HOST}${path}`,
    { method: 'GET', headers: { host: ADMIN_HOST, 'x-forwarded-proto': 'https', ...(cookie ? { cookie } : {}) }, redirect: 'manual' },
    {},
  );

const cookieFor = async (authUserId: number) =>
  `${COOKIE_NAME}=${await encode({ token: { sub: String(authUserId) }, secret: SECRET, salt: COOKIE_NAME })}`;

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
  await seedOwnerWithPet(raw, { authUserId: OWNER, profileId: OWNER, username: 'owner', fullName: 'Owner Person', petId: 1, petName: 'Rex' });
  await seedUser(raw, { authUserId: ADMIN, profileId: ADMIN, username: 'admin', fullName: 'Admin Person' });
  await raw`update user_profiles set is_admin = true where id = ${ADMIN}`;
  await seedUser(raw, { authUserId: NEWBIE, profileId: NEWBIE, username: 'newbie', fullName: 'New Person' });
  await seedUser(raw, { authUserId: OLDIE, profileId: OLDIE, username: 'oldie', fullName: 'Old Person' });
  await seedUser(raw, { authUserId: DEMO, profileId: DEMO, username: 'demo_mango', fullName: 'Demo' });
  await raw`insert into auth_users (id, name, email) values (${DIRECTORY_ID}, 'PawPi Directory', 'directory@example.com')`;
  await raw`insert into user_profiles (id, auth_user_id, username, onboarding_completed) values (${DIRECTORY_ID}, ${DIRECTORY_ID}, 'pawpi_directory', true)`;
  // Ages: everyone "now" except these.
  await raw`update user_profiles set created_at = now() - interval '2 days' where id = ${NEWBIE}`;
  await raw`update user_profiles set created_at = now() - interval '60 days', banned_at = now() - interval '1 day' where id = ${OLDIE}`;
  await raw`update user_profiles set created_at = now() - interval '90 days' where id in (${OWNER}, ${ADMIN})`;
  await raw`update user_profiles set is_demo = true where id = ${DEMO}`;
  // Seen in the app: newbie yesterday, owner 20 days ago, demo just now (not counted).
  await raw`insert into device_push_tokens (user_id, token, updated_at) values
            (${NEWBIE}, 'tok-newbie', now() - interval '1 day'),
            (${OWNER}, 'tok-owner', now() - interval '20 days'),
            (${DEMO}, 'tok-demo', now())`;
  // Posts: two visible (one today), one hidden.
  await seedPost(raw, { postId: 50, userId: OWNER, petId: 1 });
  await seedPost(raw, { postId: 51, userId: OWNER, petId: 1 });
  await seedPost(raw, { postId: 52, userId: OWNER, petId: 1 });
  await raw`update posts set created_at = now() - interval '3 days' where id = 50`;
  await raw`update posts set hidden_at = now() where id = 52`;
  // Reports against the owner: 2 open (oldest 5 hours ago) + 1 dismissed.
  await raw`insert into content_reports (reporter_user_id, target_type, target_id, reason, status, created_at) values
            (${NEWBIE}, 'post', 50, 'spam', 'open', now() - interval '5 hours'),
            (${NEWBIE}, 'user_profile', ${OWNER}, 'harassment', 'open', now() - interval '1 hour'),
            (${OLDIE}, 'post', 51, 'other', 'dismissed', now() - interval '2 days')`;
});

afterAll(async () => {
  await resetDb(raw);
  await raw.end();
  await asApp.end();
  const sql = (await import('@/app/api/utils/sql')) as any;
  await sql.default.end?.();
  vi.unstubAllEnvs();
});

describe('GET /api/admin/overview', () => {
  it('admin-only', async () => {
    expect((await call('/api/admin/overview')).status).toBe(401);
    expect((await call('/api/admin/overview', await cookieFor(OWNER))).status).toBe(403);
  });

  it('counts people, sightings, posts, reports and requests (no directory, no demo)', async () => {
    const res = await call('/api/admin/overview', await cookieFor(ADMIN));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.counts).toEqual({
      new_users_24h: 0,
      new_users_7d: 1, // newbie
      new_users_30d: 1,
      seen_users_7d: 1, // newbie (demo excluded)
      seen_users_30d: 2, // + owner
      posts_total: 2, // 52 is hidden
      posts_24h: 1,
      open_reports: 2,
      pending_business_requests: 0,
    });
    const ageHours = (Date.now() - new Date(body.oldest_open_report_at).getTime()) / 3_600_000;
    expect(ageHours).toBeGreaterThan(4.9);
    expect(ageHours).toBeLessThan(5.1);
  });

  it('the function itself refuses a non-admin identity', async () => {
    await expect(
      asApp.begin(async (tx) => {
        await tx`select set_config('app.current_user_id', ${String(OWNER)}, true)`;
        return tx`select * from app_admin_overview()`;
      }),
    ).rejects.toThrow(/not an admin/);
  });
});

describe('GET /api/admin/users', () => {
  it('admin-only', async () => {
    expect((await call('/api/admin/users?q=ow')).status).toBe(401);
    expect((await call('/api/admin/users?q=ow', await cookieFor(NEWBIE))).status).toBe(403);
  });

  it('finds by handle prefix and shows account metadata only', async () => {
    const res = await call('/api/admin/users?q=%40own', await cookieFor(ADMIN));
    const body = await res.json();
    expect(body.users).toHaveLength(1);
    const u = body.users[0];
    expect(Object.keys(u).sort()).toEqual(
      ['banned_at', 'created_at', 'id', 'is_admin', 'last_seen_at', 'reports_against', 'role', 'username'].sort(),
    );
    expect(u).toMatchObject({ id: OWNER, username: 'owner', role: 'pet_owner', is_admin: false, banned_at: null, reports_against: 3 });
    expect(u.last_seen_at).not.toBeNull();
    const text = JSON.stringify(body);
    for (const leak of ['@example.com', 'Owner Person', 'Rex', 'spam', 'harassment', 'post-50']) {
      expect(text, leak).not.toContain(leak);
    }
  });

  it('finds by exact email (never a partial one), and never returns it', async () => {
    const admin = await cookieFor(ADMIN);
    const exact = await (await call('/api/admin/users?q=OLDIE%40example.com', admin)).json();
    expect(exact.users.map((u: any) => u.id)).toEqual([OLDIE]);
    expect(exact.users[0].banned_at).not.toBeNull();
    expect(JSON.stringify(exact)).not.toContain('example.com');
    const partial = await (await call('/api/admin/users?q=oldie%40example', admin)).json();
    expect(partial.users).toEqual([]);
  });

  it('finds by account number; too-short queries and wildcards find nothing extra', async () => {
    const admin = await cookieFor(ADMIN);
    expect((await (await call(`/api/admin/users?q=${NEWBIE}`, admin)).json()).users).toEqual([]); // 1 character
    expect((await (await call('/api/admin/users?q=%25%25', admin)).json()).users).toEqual([]); // "%%" is literal
    expect((await (await call('/api/admin/users?q=__', admin)).json()).users).toEqual([]); // "__" is literal
    const byId = await (await call(`/api/admin/users?q=0${NEWBIE}`, admin)).json();
    expect(byId.users.map((u: any) => u.id)).toEqual([NEWBIE]);
  });

  it('never lists the directory system account', async () => {
    const res = await (await call('/api/admin/users?q=pawpi_dir', await cookieFor(ADMIN))).json();
    expect(res.users).toEqual([]);
  });
});
