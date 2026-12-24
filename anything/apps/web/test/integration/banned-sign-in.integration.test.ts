// A moderation ban (app_ban_user) must eject the account, not just hide its content: proven end to
// end through the REAL server entry (__create/index.ts) against the throwaway Postgres.

import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import type { Sql } from 'postgres';
import { hash } from 'argon2';
import { makeTestSql, resetDb } from './db';

vi.mock('react-router-hono-server/node', () => ({
  createHonoServer: async ({ app }: { app: unknown }) => app,
}));
vi.mock('@/auth', async () => {
  // @ts-expect-error plain JS module
  const { default: CreateAuth } = await import('../../src/__create/@auth/create.js');
  return CreateAuth();
});

const SECRET = 'banned-account-signin-test-secret-0123456789';
const SITE = 'https://www.pawpi.info';
const EMAIL = 'banned-sign-in@example.com';
const PASSWORD = 'integration-only-passphrase';

let raw: Sql;
let app: any;

const call = (method: string, path: string, headers: Record<string, string> = {}, body?: string) =>
  app.request(
    `http://www.pawpi.info${path}`,
    { method, headers: { host: 'www.pawpi.info', 'x-forwarded-proto': 'https', ...headers }, body },
    {},
  );
const cookiesFrom = (res: Response) => res.headers.getSetCookie();

async function signIn() {
  const csrf = await call('GET', '/api/auth/csrf');
  const { csrfToken } = await csrf.json();
  const cookie = cookiesFrom(csrf).map((c) => c.split(';')[0]).join('; ');
  return call(
    'POST',
    '/api/auth/callback/credentials-signin',
    { origin: SITE, 'sec-fetch-site': 'same-origin', cookie, 'content-type': 'application/x-www-form-urlencoded' },
    new URLSearchParams({ csrfToken, email: EMAIL, password: PASSWORD, callbackUrl: '/' }).toString(),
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
  app = (await import('../../__create/index')).default;
}, 60_000);

beforeEach(async () => {
  await resetDb(raw);
  await raw`insert into auth_users (id, name, email) values (60, 'web', ${EMAIL})`;
  await raw`insert into user_profiles (id, auth_user_id, username, full_name) values (60, 60, 'bannedsignin', 'Before')`;
  await raw`insert into auth_accounts ("userId", provider, type, "providerAccountId", password)
            values (60, 'credentials', 'credentials', '60', ${await hash(PASSWORD)})`;
});

afterAll(async () => {
  await resetDb(raw);
  await raw.end();
  const sql = (await import('@/app/api/utils/sql')) as any;
  await sql.default.end?.();
  vi.unstubAllEnvs();
});

describe('a banned account cannot sign back in', () => {
  it('signs in normally while not banned', async () => {
    const res = await signIn();
    expect(cookiesFrom(res).some((c) => c.includes('authjs.session-token'))).toBe(true);
  });

  it('refuses sign-in once banned_at is set, with the same generic failure as a wrong password', async () => {
    await raw`update user_profiles set banned_at = now() where id = 60`;
    const res = await signIn();
    expect(cookiesFrom(res).some((c) => c.includes('authjs.session-token'))).toBe(false);
    expect(res.status).toBe(302);
    const location = res.headers.get('location')!;
    expect(location).toContain('error=CredentialsSignin');
  });

  it('no matching profile row (same as a lookup error) fails open — the real password still signs in', async () => {
    await raw`delete from user_profiles where id = 60`;
    const res = await signIn();
    expect(cookiesFrom(res).some((c) => c.includes('authjs.session-token'))).toBe(true);
  });
});
