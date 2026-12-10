// Migration 0182 — anonymized insights foundation, proven on real Postgres.
//
//  - insights_consents: owner reads/appends own rows as pawpi_app, cannot forge another owner's, cannot edit/delete (append-only).
//  - app_record_demand_signal: validates + coarsens every field; no identity column exists to fill.
//  - app_refresh_insights: ON by default (no consent row = contributing), an opt-out removes the owner on the next refresh,
//    demo accounts never count, and a cell below 10 owners / 10 searches is never written.
//  - insights_aggregates + demand_signals: only an admin can read them.
//  - verify_0182.sql reads PASS on every row, and its key rows can FAIL.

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

const MONTH = '2026-11-01';
const IN_MONTH = '2026-11-15T12:00:00Z';

/** n owners (profile ids from `start`), each with one dog of `breed` that logged a walk + (for `vomitEvery`) a vomit in MONTH. */
async function seedCohort(n: number, opts: { start?: number; breed?: string; vomitEvery?: number; demo?: boolean } = {}) {
  const { start = 1, breed = 'Labrador', vomitEvery = 2, demo = false } = opts;
  for (let i = 0; i < n; i++) {
    const id = start + i;
    await raw`insert into auth_users (id, name, email) values (${id}, ${'u' + id}, ${'u' + id + '@example.com'})`;
    await raw`insert into user_profiles (id, auth_user_id, username, onboarding_completed, is_demo)
              values (${id}, ${id}, ${'u' + id}, true, ${demo})`;
    await raw`insert into pets (id, owner_user_id, name, species, breed, birthday, weight, weight_unit)
              values (${id}, ${id}, ${'Pet' + id}, 'dog', ${breed}, '2022-03-01', 30, 'kg')`;
    await raw`insert into health_walk_logs (pet_id, owner_user_id, start_time, duration_minutes)
              values (${id}, ${id}, ${IN_MONTH}, 40)`;
    await raw`insert into health_weight_logs (pet_id, owner_user_id, logged_at, weight, weight_unit)
              values (${id}, ${id}, ${IN_MONTH}, ${20 + i}, 'kg')`;
    if (i % vomitEvery === 0) {
      await raw`insert into health_vomit_logs (pet_id, owner_user_id, logged_at) values (${id}, ${id}, ${IN_MONTH})`;
    }
  }
}
const refresh = async () => (await raw`select app_refresh_insights(${MONTH}::date) as n`)[0].n as number;
const cell = async (dims: object, metric: string) =>
  (await raw`select value::float8 as v, sample_owners from insights_aggregates
             where dataset = 'pet_health' and period_month = ${MONTH} and dims = ${raw.json(dims as any)} and metric = ${metric}`)[0];

describe('0182 consent ledger (insights_consents)', () => {
  it('owner appends + reads own rows; cannot forge, edit or delete', async () => {
    await seedCohort(2);
    await asApp(1, (tx) => tx`insert into insights_consents (owner_user_id, opted_in, consent_version, source)
                                values (1, false, '2026-12-09', 'settings')`);
    await expect(
      asApp(1, (tx) => tx`insert into insights_consents (owner_user_id, opted_in, consent_version, source)
                          values (2, false, '2026-12-09', 'settings')`),
    ).rejects.toThrow(/row-level security/);
    expect(await asApp(1, (tx) => tx`select owner_user_id from insights_consents`)).toHaveLength(1);
    expect(await asApp(2, (tx) => tx`select owner_user_id from insights_consents`)).toHaveLength(0);
    expect(await asApp(null, (tx) => tx`select owner_user_id from insights_consents`)).toHaveLength(0);
    const upd = await asApp(1, (tx) => tx`update insights_consents set opted_in = true returning id`);
    const del = await asApp(1, (tx) => tx`delete from insights_consents returning id`);
    expect(upd).toHaveLength(0);
    expect(del).toHaveLength(0);
  });

  it('rejects an unknown source', async () => {
    await seedCohort(1);
    await expect(
      asApp(1, (tx) => tx`insert into insights_consents (owner_user_id, opted_in, consent_version, source)
                          values (1, true, '2026-12-09', 'sneaky')`),
    ).rejects.toThrow(/insights_consents_source_check/);
  });
});

describe('0182 demand signals', () => {
  it('records a coarse, validated signal and drops anything identifying', async () => {
    const wanted = (await raw`select ((now() at time zone 'utc')::date + 3) as d`)[0].d;
    const ok = await asApp(null, (tx) => tx`select app_record_demand_signal(
      'Vet', '  Palermo,   CABA ', ${wanted}::date, 'Morning', array['open_now','HAS_SLOTS','bad value!'], 0, 'ios') as ok`);
    expect(ok[0].ok).toBe(true);
    const [row] = await raw`select * from demand_signals`;
    expect(row.category).toBe('vet');
    expect(row.area).toBe('palermo, caba');
    expect(row.lead_days).toBe(3);
    expect(row.wanted_part).toBe('morning');
    expect(row.filters).toEqual(['has_slots', 'open_now']);
    expect(row.result_bucket).toBe('0');
    expect(row.platform).toBe('ios');
  });

  it('an address-like area is dropped; a bad category records nothing', async () => {
    await asApp(1, (tx) => tx`select app_record_demand_signal('groomer', 'Av. Santa Fe 1234', null, null, null, 12, 'web')`);
    const bad = await asApp(1, (tx) => tx`select app_record_demand_signal('drop table', 'x', null, null, null, 1, 'web') as ok`);
    expect(bad[0].ok).toBe(false);
    const rows = await raw`select area, result_bucket from demand_signals`;
    expect(rows).toEqual([{ area: null, result_bucket: '10+' }]);
  });

  it('pawpi_app cannot insert directly or read raw rows without admin', async () => {
    await expect(asApp(1, (tx) => tx`insert into demand_signals (category, result_bucket) values ('vet', '0')`))
      .rejects.toThrow(/row-level security/);
    await raw`insert into demand_signals (category, result_bucket) values ('vet', '0')`;
    expect(await asApp(1, (tx) => tx`select id from demand_signals`)).toHaveLength(0);
  });
});

describe('0182 app_refresh_insights', () => {
  it('on by default: 10 owners with no consent row produce cells', async () => {
    await seedCohort(10);
    expect(await refresh()).toBeGreaterThan(0);
    const active = await cell({ species: 'dog' }, 'active_pets');
    expect(active).toEqual({ v: 10, sample_owners: 10 });
    expect((await cell({ species: 'dog' }, 'share_vomit')).v).toBeCloseTo(0.5, 4);
    expect((await cell({ species: 'dog', breed: 'labrador' }, 'active_pets')).v).toBe(10);
    expect((await cell({ species: 'dog', age_band: '4_7' }, 'active_pets')).v).toBe(10);
    expect((await cell({ species: 'dog' }, 'median_weight_kg')).v).toBeCloseTo(24.5, 4);
  });

  it('an opt-out drops the cohort below k: nothing is written, and re-running replaces the month', async () => {
    await seedCohort(10);
    expect(await refresh()).toBeGreaterThan(0);
    await raw`insert into insights_consents (owner_user_id, opted_in, consent_version, source) values (3, false, '2026-12-09', 'settings')`;
    expect(await refresh()).toBe(0);
    expect(await raw`select id from insights_aggregates where dataset = 'pet_health'`).toHaveLength(0);
  });

  it('opting back in counts again (latest row wins)', async () => {
    await seedCohort(10);
    await raw`insert into insights_consents (owner_user_id, opted_in, consent_version, source, created_at)
              values (3, false, '2026-12-09', 'settings', now() - interval '2 days'),
                     (3, true,  '2026-12-09', 'settings', now() - interval '1 day')`;
    expect(await refresh()).toBeGreaterThan(0);
    expect((await cell({ species: 'dog' }, 'active_pets')).v).toBe(10);
  });

  it('demo accounts never count', async () => {
    await seedCohort(9);
    await seedCohort(1, { start: 50, demo: true });
    expect(await refresh()).toBe(0);
  });

  it('a breed with fewer than 10 owners is suppressed while the species total still shows', async () => {
    await seedCohort(10);
    await seedCohort(3, { start: 20, breed: 'Beagle' });
    await refresh();
    expect((await cell({ species: 'dog' }, 'active_pets')).v).toBe(13);
    expect(await cell({ species: 'dog', breed: 'beagle' }, 'active_pets')).toBeUndefined();
  });

  it('demand cells need >= 10 searches; the CHECK refuses a hand-written small cell', async () => {
    for (let i = 0; i < 10; i++) {
      await raw`insert into demand_signals (occurred_on, category, area, result_bucket) values ('2026-11-20', 'vet', 'palermo', ${i < 4 ? '0' : '10+'})`;
    }
    for (let i = 0; i < 3; i++) {
      await raw`insert into demand_signals (occurred_on, category, result_bucket) values ('2026-11-20', 'walker', '0')`;
    }
    await refresh();
    const rows = await raw`select dims, metric, value::float8 as v from insights_aggregates where dataset = 'demand' order by metric`;
    expect(rows.some((r: any) => r.dims.category === 'walker')).toBe(false);
    const zero = rows.find((r: any) => r.metric === 'share_zero_results' && JSON.stringify(r.dims) === '{"category":"vet"}');
    expect(zero?.v).toBeCloseTo(0.4, 4);
    await expect(raw`insert into insights_aggregates (dataset, period_month, metric, value, sample_events)
                     values ('demand', '2026-11-01', 'searches', 3, 3)`).rejects.toThrow(/insights_aggregates_k_check/);
  });

  it('only an admin can read aggregates', async () => {
    await seedCohort(10);
    await refresh();
    expect(await asApp(1, (tx) => tx`select id from insights_aggregates`)).toHaveLength(0);
    await raw`update user_profiles set admin_role = 'owner' where id = 2`;
    expect((await asApp(2, (tx) => tx`select id from insights_aggregates`)).length).toBeGreaterThan(0);
  });
});

describe('verify_0182.sql', () => {
  const verifySql = readFileSync(join(MIGRATIONS_DIR, '..', 'verify_0182.sql'), 'utf8');
  type Row = { ord: number; check_name: string; detail: string; status: string };
  async function run(setup: string[]): Promise<Row[]> {
    const ROLLBACK = new Error('rollback');
    let rows: Row[] = [];
    await raw.begin(async (tx) => {
      for (const stmt of setup) await tx.unsafe(stmt);
      rows = await tx.unsafe<Row[]>(verifySql);
      throw ROLLBACK;
    }).catch((e) => { if (e !== ROLLBACK) throw e; });
    return rows;
  }
  const status = (rows: Row[], ord: number) => rows.find((r) => r.ord === ord)?.status;

  it('every row reads PASS', async () => {
    const rows = await run([]);
    expect(rows).toHaveLength(9);
    const failing = rows.filter((r) => r.status !== 'PASS').map((r) => `${r.ord} ${r.check_name} -> ${r.detail}`);
    expect(failing, `rows not PASS:\n${failing.join('\n')}`).toEqual([]);
  });

  it('runs BEFORE 0182 is applied (the workflow does): rows 1-8 read FAIL, nothing errors', async () => {
    const rows = await run([
      'drop function app_refresh_insights(date)',
      'drop function app_record_demand_signal(text, text, date, text, text[], integer, text)',
      'drop table insights_aggregates',
      'drop table demand_signals',
      'drop table insights_consents',
    ]);
    expect(rows).toHaveLength(9);
    for (let ord = 1; ord <= 8; ord++) expect(status(rows, ord), `row ${ord}`).toBe('FAIL');
  });

  it('row 9 FAILs when a cell under k exists', async () => {
    expect(status(await run([
      'alter table insights_aggregates drop constraint insights_aggregates_k_check',
      "insert into insights_aggregates (dataset, period_month, metric, value, sample_events) values ('demand', '2026-11-01', 'searches', 3, 3)",
    ]), 9)).toBe('FAIL');
  });

  it('row 2 FAILs without FORCE RLS', async () => {
    expect(status(await run(['alter table demand_signals no force row level security']), 2)).toBe('FAIL');
  });

  it('row 3 FAILs when an UPDATE policy makes the ledger editable', async () => {
    expect(status(await run([
      'create policy x on insights_consents for update using (owner_user_id = current_app_user_id())',
    ]), 3)).toBe('FAIL');
  });

  it('row 5 FAILs when demand_signals gains a user column', async () => {
    expect(status(await run(['alter table demand_signals add column user_id integer']), 5)).toBe('FAIL');
  });

  it('row 8 FAILs when PUBLIC can execute the refresh', async () => {
    expect(status(await run(['grant execute on function app_refresh_insights(date) to public']), 8)).toBe('FAIL');
  });
});
