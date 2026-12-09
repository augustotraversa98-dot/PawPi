// Step E, part 2: the admin console's Businesses screen (0169), through the REAL server entry and real Postgres.
// Owner + support only (claims.read); verification status and the request history per listing; never a request's
// evidence or note, never an email or a person's name.

import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import type { Sql } from 'postgres';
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

const SECRET = 'admin-businesses-test-secret-0123456789';
const HOST = 'admin-console.pawpi.info';
const COOKIE_NAME = '__Secure-authjs.session-token';
const DIRECTORY_ID = 2147000001;
const OWNER = 1;
const MODERATOR = 2;
const SUPPORT = 3;
const ANA = 4; // a business owner
const BOB = 5; // another requester

let raw: Sql;
let app: any;

const get = async (who: number, path: string) =>
  app.request(
    `http://${HOST}${path}`,
    {
      method: 'GET',
      headers: {
        host: HOST,
        'x-forwarded-proto': 'https',
        cookie: `${COOKIE_NAME}=${await encode({ token: { sub: String(who) }, secret: SECRET, salt: COOKIE_NAME })}`,
      },
    },
    {},
  );

beforeAll(async () => {
  raw = makeTestSql();
  const url = new URL(inject('TEST_DATABASE_URL'));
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
  for (const [id, name] of [
    [OWNER, 'boss'],
    [MODERATOR, 'mod'],
    [SUPPORT, 'helper'],
    [ANA, 'ana_vet'],
    [BOB, 'bob'],
  ] as const) {
    await seedUser(raw, { authUserId: id, profileId: id, username: name, fullName: `${name} Fullname` });
  }
  await raw`update user_profiles set admin_role = 'owner' where id = ${OWNER}`;
  await raw`update user_profiles set admin_role = 'moderator' where id = ${MODERATOR}`;
  await raw`update user_profiles set admin_role = 'support' where id = ${SUPPORT}`;
  await raw`insert into auth_users (id, name, email) values (${DIRECTORY_ID}, 'PawPi Directory', 'directory@example.com')`;
  await raw`insert into user_profiles (id, auth_user_id, username, onboarding_completed) values (${DIRECTORY_ID}, ${DIRECTORY_ID}, 'pawpi_directory', true)`;
  // 1000: claimed by Ana after Bob was rejected; 1001: an unclaimed directory draft; 1002: someone else's own listing.
  await raw`insert into providers (id, owner_user_profile_id, provider_type, name, slug, status, source, claim_status) values
            (1000, ${ANA}, 'vet', 'Clinica Sur', 'clinica-sur', 'published', 'serpapi_gmaps', 'claimed'),
            (1001, ${DIRECTORY_ID}, 'groomer', 'Peluqueria 100%_Norte', 'peluqueria-norte', 'draft', 'serpapi_gmaps', 'unclaimed'),
            (1002, ${BOB}, 'walker', 'Paseos Bob', 'paseos-bob', 'published', 'owner', 'claimed')`;
  await raw`insert into provider_claims (id, provider_id, claimant_user_profile_id, status, method, evidence, note, created_at, decided_at, decided_by) values
            (80, 1000, ${BOB}, 'rejected', 'email', '{"email":"bob@example.com"}'::jsonb, 'secret note from bob', now() - interval '3 days', now() - interval '2 days', ${SUPPORT}),
            (81, 1000, ${ANA}, 'approved', 'phone', '{"phone":"+54 11 5555 0000"}'::jsonb, 'call me', now() - interval '1 day', now(), ${OWNER})`;
});

afterAll(async () => {
  await resetDb(raw);
  await raw.end();
  const sql = (await import('@/app/api/utils/sql')) as any;
  await sql.default.end?.();
  vi.unstubAllEnvs();
});

describe('GET /api/admin/businesses', () => {
  it('owner and support can search; a moderator and a plain user cannot', async () => {
    expect((await get(OWNER, '/api/admin/businesses?q=clinica')).status).toBe(200);
    expect((await get(SUPPORT, '/api/admin/businesses?q=clinica')).status).toBe(200);
    expect((await get(MODERATOR, '/api/admin/businesses?q=clinica')).status).toBe(403);
    expect((await get(ANA, '/api/admin/businesses?q=clinica')).status).toBe(403);
  });

  it('verification status and the request history, newest first, by handle only', async () => {
    const body = await (await get(SUPPORT, '/api/admin/businesses?q=clinica')).json();
    expect(body.businesses).toHaveLength(1);
    const b = body.businesses[0];
    expect(b).toMatchObject({ id: 1000, claim_status: 'claimed', is_directory_listing: false, owner: { id: ANA, username: 'ana_vet' } });
    expect(b.claims.map((c: any) => [c.id, c.status, c.method, c.claimant_username, c.decided_by_username])).toEqual([
      [81, 'approved', 'phone', 'ana_vet', 'boss'],
      [80, 'rejected', 'email', 'bob', 'helper'],
    ]);
    const text = JSON.stringify(body);
    for (const leak of ['bob@example.com', '5555', 'secret note', 'call me', 'Fullname', 'evidence', '"note"']) {
      expect(text, leak).not.toContain(leak);
    }
  });

  it('finds drafts and directory listings too, by number or fragment; wildcards are literal', async () => {
    const byNumber = await (await get(OWNER, '/api/admin/businesses?q=1001')).json();
    expect(byNumber.businesses.map((b: any) => [b.id, b.status, b.claim_status, b.is_directory_listing, b.owner])).toEqual([
      [1001, 'draft', 'unclaimed', true, null],
    ]);
    const literal = await (await get(OWNER, '/api/admin/businesses?q=100%25_')).json();
    expect(literal.businesses.map((b: any) => b.id)).toEqual([1001]);
    const none = await (await get(OWNER, '/api/admin/businesses?q=%25%25')).json();
    expect(none.businesses).toEqual([]);
  });
});
