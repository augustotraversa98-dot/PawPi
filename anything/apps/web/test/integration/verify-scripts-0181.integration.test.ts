// verify_0181.sql (daily carousel slots) must read PASS on every row against the harness schema, each row must be able to FAIL,
// and — the case the approval workflow (db-migrate.yml) hit on 2026-12-09 — it must RUN and read FAIL (never error) on a database
// where 0181 is not applied yet: the workflow runs verify BEFORE applying to tell "not applied yet" from "could not tell".

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import { makeTestSql } from './db';
import { MIGRATIONS_DIR } from './migrate';

let raw: Sql;
beforeAll(() => {
  raw = makeTestSql();
});
afterAll(async () => {
  await raw.end();
});

const verifySql = readFileSync(join(MIGRATIONS_DIR, '..', 'verify_0181.sql'), 'utf8');
type Row = { ord: number; check_name: string; detail: string; status: string };

// Runs the script inside a transaction that is always rolled back (as the superuser, like the SQL editor).
async function run(setup: string[]): Promise<Row[]> {
  const ROLLBACK = new Error('rollback');
  let rows: Row[] = [];
  await raw
    .begin(async (tx) => {
      for (const stmt of setup) await tx.unsafe(stmt);
      rows = await tx.unsafe<Row[]>(verifySql);
      throw ROLLBACK;
    })
    .catch((e) => {
      if (e !== ROLLBACK) throw e;
    });
  return rows;
}
const status = (rows: Row[], ord: number) => rows.find((r) => r.ord === ord)?.status;

// The pre-0181 schema: no daily_slot column (dropping it also drops its CHECK and the slot index), the 0103 index back.
const PRE_0181 = [
  'alter table posts drop column daily_slot',
  'create unique index idx_posts_one_daily_per_author_per_pet_per_day on posts (pet_id, user_id, post_date) where (is_daily_update = true)',
];

describe('verify_0181.sql', () => {
  it('every row reads PASS', async () => {
    const rows = await run([]);
    expect(rows).toHaveLength(6);
    const failing = rows.filter((r) => r.status !== 'PASS').map((r) => `${r.ord} ${r.check_name} -> ${r.detail}`);
    expect(failing, `rows not PASS:\n${failing.join('\n')}`).toEqual([]);
  });

  it('BEFORE 0181 is applied it runs without error and reads FAIL (so the workflow applies it)', async () => {
    const rows = await run(PRE_0181);
    expect(rows).toHaveLength(6);
    expect([1, 2, 3, 4].map((n) => status(rows, n))).toEqual(['FAIL', 'FAIL', 'FAIL', 'FAIL']);
    expect(status(rows, 5)).toBe('PASS'); // existing rows count as slot 1
  });

  it('row 4 FAILs while the old one-per-day index is still there', async () => {
    const rows = await run([PRE_0181[1]]);
    expect(status(rows, 4)).toBe('FAIL');
  });

  it('row 6 FAILs when posts loses FORCE row level security', async () => {
    expect(status(await run(['alter table posts no force row level security']), 6)).toBe('FAIL');
  });
});
