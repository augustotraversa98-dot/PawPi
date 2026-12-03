// The admin console's hand-applied migrations (0166–0169) each ship a supabase/verify_NNNN.sql that the owner pastes into
// the Supabase SQL editor right after the migration; every row must read PASS. Run each one here against the real
// migrations, so a broken verify file (or a migration that no longer matches it) fails CI instead of the morning check.
// The directory's system account is seeded the way 0124 creates it (role 'admin'), since verify_0168 checks it never
// receives report alerts.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Sql } from 'postgres';
import { makeTestSql, resetDb, seedUser, MIGRATIONS_DIR } from './db';

let raw: Sql;

beforeAll(async () => {
  raw = makeTestSql();
  await resetDb(raw);
  await seedUser(raw, { authUserId: 1, profileId: 1, username: 'admin', fullName: null });
  await raw`update user_profiles set is_admin = true where id = 1`;
  await seedUser(raw, { authUserId: 2147000001, profileId: 2147000001, username: 'pawpi_directory', fullName: null });
  await raw`update user_profiles set role = 'admin' where id = 2147000001`;
});

afterAll(async () => {
  await resetDb(raw);
  await raw.end();
});

describe('admin console verify files read PASS on every row', () => {
  it.each([
    ['0166', 9],
    ['0167', 8],
    ['0168', 9],
    ['0169', 6],
  ])('verify_%s.sql (%i rows)', async (n, count) => {
    const file = path.resolve(MIGRATIONS_DIR, '..', `verify_${n}.sql`);
    const rows = await raw.unsafe(await readFile(file, 'utf8'));
    expect(rows.length).toBe(count);
    for (const r of rows) expect(`${r.ord} ${r.check_name}: ${r.status} (${r.detail})`).toMatch(/: PASS \(/);
  });
});
