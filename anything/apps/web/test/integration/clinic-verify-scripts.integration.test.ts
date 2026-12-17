// The clinic-file verify scripts, RUN on real Postgres. The approval-gated migration workflow stops when a verify has a
// SQL error, and reports a failure when a row is not PASS after applying. 0212 failed that way on 2026-12-13
// (text || "char" is ambiguous), and 0213 looked for a constraint text that Postgres prints with parentheses.
// A test that only reads the files cannot catch either.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import { MIGRATIONS_DIR, makeTestSql } from './db';

let raw: Sql;

beforeAll(() => {
  raw = makeTestSql();
});

afterAll(async () => {
  await raw.end();
});

describe('clinic-file verify scripts run and read all PASS once every migration is applied', () => {
  it.each(['0210', '0211', '0212', '0213', '0214', '0215', '0216', '0217', '0219', '0222'])('verify_%s.sql', async (number) => {
    const rows = await raw.unsafe(readFileSync(join(MIGRATIONS_DIR, '..', `verify_${number}.sql`), 'utf8'));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((r) => r.status !== 'PASS')).toEqual([]);
  });
});
