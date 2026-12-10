// Migration 0193 — anonymous behaviour counters, proven on real Postgres.
//
//  - app_record_behaviour counts a signed-in contributing owner; NOT an opted-out owner, a demo or a testing account, or a
//    call with nobody signed in (the feature itself is untouched: the function just returns false).
//  - Fixed vocabulary: an unknown surface/action pair is refused, other odd values are coarsened, never stored raw.
//  - The same key adds up (one row per day × key), and the local hour becomes a part of day.
//  - pawpi_app cannot insert directly or read rows; only an admin reads them (app_admin_behaviour too).
//  - verify_0193.sql reads PASS on every row, FAIL before 0193, and its key rows can FAIL.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import postgres from 'postgres';
import type { Sql } from 'postgres';
import { makeTestSql, resetDb } from './db';
import { MIGRATIONS_DIR } from './migrate';

let raw: Sql;
let app: Sql;

function asApp<T>(userId: number | null, fn: (tx: Sql) => Promise<T>): Promise<T> {
  return app.begin(async (tx) => {
    await tx`select set_config('app.current_user_id', ${userId === null ? '' : String(userId)}, true)`;
    return fn(tx as unknown as Sql);
  }) as Promise<T>;
}

beforeAll(() => {
  raw = makeTestSql();
  const url = new URL(inject('TEST_DATABASE_URL'));
  app = postgres({
    host: url.hostname, port: Number(url.port),
    database: url.pathname.replace(/^\//, ''),
    username: 'pawpi_app', password: 'pawpi_app', max: 1, onnotice: () => {},
  });
});
afterAll(async () => { await app.end(); await raw.end(); });
afterEach(async () => { await resetDb(raw); });

async function seedOwner(id: number, opts: { demo?: boolean; testing?: boolean } = {}) {
  await raw`insert into auth_users (id, name, email) values (${id}, ${'u' + id}, ${'u' + id + '@example.com'})`;
  await raw`insert into user_profiles (id, auth_user_id, username, onboarding_completed, is_demo, sees_test_data)
            values (${id}, ${id}, ${'u' + id}, true, ${opts.demo ?? false}, ${opts.testing ?? false})`;
}

type Args = [string, string, string | null, string | null, string | null, number | null, string | null, number | null];
const record = (userId: number | null, ...a: Args) =>
  asApp(userId, async (tx) =>
    (await tx`select app_record_behaviour(${a[0]}, ${a[1]}, ${a[2]}, ${a[3]}, ${a[4]}, ${a[5]}, ${a[6]}, ${a[7]}) as ok`)[0].ok as boolean);
const rows = () => raw`select surface, action, category, input, outcome, part_of_day, platform, events from behaviour_daily
                       order by surface, action, category`;

describe('0193 app_record_behaviour', () => {
  it('counts a contributing owner, adds up the same key, and turns the local hour into a part of day', async () => {
    await seedOwner(1);
    expect(await record(1, 'quick_add', 'saved', 'food', 'voice', 'ok', 8, 'ios', 2)).toBe(true);
    expect(await record(1, 'quick_add', 'saved', 'food', 'voice', 'ok', 9, 'ios', 1)).toBe(true);
    expect(await record(1, 'search', 'searched', 'vet', 'text', 'r0', 21, 'android', null)).toBe(true);
    expect(await rows()).toEqual([
      { surface: 'quick_add', action: 'saved', category: 'food', input: 'voice', outcome: 'ok', part_of_day: 'morning', platform: 'ios', events: 3 },
      { surface: 'search', action: 'searched', category: 'vet', input: 'text', outcome: 'r0', part_of_day: 'evening', platform: 'android', events: 1 },
    ]);
  });

  it('does not count an opted-out owner, a demo or testing account, or nobody signed in', async () => {
    await seedOwner(1);
    await seedOwner(2, { demo: true });
    await seedOwner(3, { testing: true });
    await raw`insert into insights_consents (owner_user_id, opted_in, consent_version, source) values (1, false, '2026-12-10', 'settings')`;
    for (const who of [1, 2, 3, null]) {
      expect(await record(who, 'booking', 'booked', 'vet', 'tap', 'ok', 10, 'ios', 1), `user ${who}`).toBe(false);
    }
    expect(await rows()).toHaveLength(0);
    // Turning sharing back on counts again (latest row wins).
    await raw`insert into insights_consents (owner_user_id, opted_in, consent_version, source, created_at)
              values (1, true, '2026-12-10', 'settings', now() + interval '1 second')`;
    expect(await record(1, 'booking', 'booked', 'vet', 'tap', 'ok', 10, 'ios', 1)).toBe(true);
  });

  it('refuses an unknown surface/action and coarsens odd values instead of storing them', async () => {
    await seedOwner(1);
    expect(await record(1, 'quick_add', 'booked', 'vet', 'tap', 'ok', 1, 'ios', 1)).toBe(false);
    expect(await record(1, 'diary', 'read', null, null, null, null, null, null)).toBe(false);
    expect(await record(1, 'reminder', 'created', 'Ibuprofen 400mg for Rex', 'keyboard', 'great', 99, 'windows', 9999)).toBe(true);
    expect(await rows()).toEqual([
      { surface: 'reminder', action: 'created', category: 'other', input: 'unknown', outcome: 'unknown', part_of_day: 'unknown', platform: 'unknown', events: 50 },
    ]);
  });

  it('pawpi_app cannot write or read the counters directly; only an admin reads them', async () => {
    await seedOwner(1);
    await seedOwner(2);
    await record(1, 'quick_add', 'proposed', 'walk', 'voice', 'ok', 14, 'ios', 1);
    await expect(asApp(1, (tx) => tx`insert into behaviour_daily (day, surface, action, events)
                                     values (current_date, 'search', 'searched', 1)`)).rejects.toThrow(/row-level security/);
    expect(await asApp(1, (tx) => tx`select * from behaviour_daily`)).toHaveLength(0);
    await expect(asApp(1, (tx) => tx`select * from app_admin_behaviour(30)`)).rejects.toThrow(/not an admin/);
    await raw`update user_profiles set admin_role = 'owner' where id = 2`;
    expect(await asApp(2, (tx) => tx`select * from behaviour_daily`)).toHaveLength(1);
    const read = await asApp(2, (tx) => tx`select surface, action, category, events from app_admin_behaviour(30)`);
    expect(read).toEqual([{ surface: 'quick_add', action: 'proposed', category: 'walk', events: 1 }]);
  });

  it('prunes counters older than 25 months when a new key is written', async () => {
    await seedOwner(1);
    await raw`insert into behaviour_daily (day, surface, action, events) values (current_date - interval '26 months', 'search', 'searched', 4)`;
    await record(1, 'search', 'searched', 'vet', 'text', 'r3_9', 12, 'web', 1);
    expect(await rows()).toHaveLength(1);
  });
});

describe('verify_0193.sql', () => {
  const verifySql = readFileSync(join(MIGRATIONS_DIR, '..', 'verify_0193.sql'), 'utf8');
  type Row = { ord: number; check_name: string; detail: string; status: string };
  async function run(setup: string[]): Promise<Row[]> {
    const ROLLBACK = new Error('rollback');
    let out: Row[] = [];
    await raw.begin(async (tx) => {
      for (const stmt of setup) await tx.unsafe(stmt);
      out = await tx.unsafe<Row[]>(verifySql);
      throw ROLLBACK;
    }).catch((e) => { if (e !== ROLLBACK) throw e; });
    return out;
  }
  const status = (r: Row[], ord: number) => r.find((x) => x.ord === ord)?.status;

  it('every row reads PASS', async () => {
    const r = await run([]);
    expect(r).toHaveLength(8);
    const failing = r.filter((x) => x.status !== 'PASS').map((x) => `${x.ord} ${x.check_name} -> ${x.detail}`);
    expect(failing, `rows not PASS:\n${failing.join('\n')}`).toEqual([]);
  });

  it('runs BEFORE 0193 is applied (the workflow does): every row reads FAIL, nothing errors', async () => {
    const r = await run([
      'drop function app_admin_behaviour(integer)',
      'drop function app_record_behaviour(text, text, text, text, text, integer, text, integer)',
      'drop table behaviour_daily',
    ]);
    expect(r).toHaveLength(8);
    for (let ord = 1; ord <= 8; ord++) expect(status(r, ord), `row ${ord}`).toBe('FAIL');
  });

  it('row 2 FAILs without FORCE RLS', async () => {
    expect(status(await run(['alter table behaviour_daily no force row level security']), 2)).toBe('FAIL');
  });

  it('row 4 FAILs when the counters gain a user column', async () => {
    expect(status(await run(['alter table behaviour_daily add column owner_user_id integer']), 4)).toBe('FAIL');
  });

  it('row 6 FAILs when PUBLIC can execute the writer', async () => {
    expect(status(await run([
      'grant execute on function app_record_behaviour(text, text, text, text, text, integer, text, integer) to public',
    ]), 6)).toBe('FAIL');
  });
});
