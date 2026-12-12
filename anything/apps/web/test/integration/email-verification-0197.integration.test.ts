// Confirmed email before paid voice/AI (migration 0197) — proven on the REAL tables acting AS pawpi_app.
//   email_verification_codes — FORCE RLS, admin-only read; the only writers are the two SECURITY DEFINER helpers,
//   and only sha256 hashes are stored. verify_0197.sql must read PASS on every row.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import postgres from 'postgres';
import type { Sql } from 'postgres';
import { makeTestSql, resetDb, seedUser, MIGRATIONS_DIR } from './db';

const A = { authUserId: 1, profileId: 1, username: 'ownera' };
const B = { authUserId: 2, profileId: 2, username: 'ownerb' };

let raw: Sql;
let app: Sql;

function asApp<T>(userId: number | null, fn: (tx: Sql) => Promise<T>): Promise<T> {
  return app.begin(async (tx) => {
    await tx`select set_config('app.current_user_id', ${userId === null ? '' : String(userId)}, true)`;
    return fn(tx);
  });
}

// The route's hashing: sha256("<auth id>:<code>").
const hash = (authUserId: number, code: string) =>
  crypto.createHash('sha256').update(`${authUserId}:${code}`).digest('hex');

async function create(authUserId: number, code: string, { minutes = 15, email = '' } = {}) {
  const to = email || `${authUserId === A.authUserId ? A.username : B.username}@example.com`;
  const expires = new Date(Date.now() + minutes * 60_000).toISOString();
  const rows = await asApp(authUserId, (tx) => tx<{ id: number | null }[]>`
    select app_create_email_verification_code(${authUserId}, ${hash(authUserId, code)}, ${to}, ${expires}) as id
  `);
  return rows[0]?.id ?? null;
}

async function confirm(authUserId: number, code: string) {
  const rows = await asApp(authUserId, (tx) => tx<{ result: string }[]>`
    select app_confirm_email_verification_code(${authUserId}, ${hash(authUserId, code)}) as result
  `);
  return rows[0]?.result;
}

const stamped = async (authUserId: number) =>
  (await raw`select "emailVerified" from auth_users where id = ${authUserId}`)[0]?.emailVerified ?? null;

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
});

afterAll(async () => {
  await app.end();
  await raw.end();
});

beforeEach(async () => {
  await seedUser(raw, A);
  await seedUser(raw, B);
});

afterEach(async () => {
  await resetDb(raw);
});

describe('email verification codes (0197)', () => {
  it('verify_0197.sql reads PASS on every row', async () => {
    const rows = await raw.unsafe(await readFile(path.resolve(MIGRATIONS_DIR, '..', 'verify_0197.sql'), 'utf8'));
    expect(rows.length).toBe(6);
    for (const r of rows) expect(`${r.ord} ${r.check_name}: ${r.status} (${r.detail})`).toMatch(/: PASS \(/);
  });

  it('the right code stamps emailVerified once; only the hash is stored; the app role cannot read codes', async () => {
    expect(await create(A.authUserId, '123456')).not.toBeNull();
    const stored = await raw`select code_hash from email_verification_codes where auth_user_id = ${A.authUserId}`;
    expect(stored[0].code_hash).toBe(hash(A.authUserId, '123456'));
    expect(await asApp(A.authUserId, (tx) => tx`select * from email_verification_codes`)).toHaveLength(0);

    expect(await stamped(A.authUserId)).toBeNull();
    expect(await confirm(A.authUserId, '123456')).toBe('verified');
    expect(await stamped(A.authUserId)).not.toBeNull();
    // Used: the same code cannot be replayed.
    expect(await confirm(A.authUserId, '123456')).toBe('expired');
  });

  it("another account's code never confirms this one", async () => {
    await create(A.authUserId, '111111');
    expect(await confirm(B.authUserId, '111111')).toBe('expired');
    await create(B.authUserId, '222222');
    expect(await confirm(B.authUserId, '111111')).toBe('wrong');
    expect(await stamped(B.authUserId)).toBeNull();
    expect(await stamped(A.authUserId)).toBeNull();
  });

  it('5 wrong guesses burn the code, and the right one no longer works', async () => {
    await create(A.authUserId, '123456');
    for (let i = 0; i < 4; i++) expect(await confirm(A.authUserId, '000000')).toBe('wrong');
    expect(await confirm(A.authUserId, '000000')).toBe('expired');
    expect(await confirm(A.authUserId, '123456')).toBe('expired');
    expect(await stamped(A.authUserId)).toBeNull();
  });

  it('a new code replaces the old one; an expired code does not work', async () => {
    await create(A.authUserId, '111111');
    await create(A.authUserId, '222222');
    expect(await confirm(A.authUserId, '111111')).toBe('wrong');
    await create(A.authUserId, '333333', { minutes: -1 });
    expect(await confirm(A.authUserId, '333333')).toBe('expired');
  });

  it('at most 5 codes an hour per account', async () => {
    for (let i = 0; i < 5; i++) expect(await create(A.authUserId, `00000${i}`)).not.toBeNull();
    expect(await create(A.authUserId, '999999')).toBeNull();
    expect(await create(B.authUserId, '999999')).not.toBeNull();
  });

  it('does not stamp when the account changed its address after the code was sent', async () => {
    await create(A.authUserId, '123456', { email: 'old@example.com' });
    expect(await confirm(A.authUserId, '123456')).toBe('verified');
    expect(await stamped(A.authUserId)).toBeNull();
  });
});
