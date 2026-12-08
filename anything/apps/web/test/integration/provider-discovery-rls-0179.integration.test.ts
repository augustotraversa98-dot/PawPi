// 0179 — provider discovery RLS speed, on REAL Postgres acting AS pawpi_app.
//
// The Services / find-a-provider list reads every provider_locations + provider_capabilities row of the
// published directory. Before 0179 each row's RLS check called two SECURITY DEFINER helpers
// (app_is_provider_admin via the FOR ALL admin policy, then app_is_active_staff_of) before the cheap
// "provider is published" test. 0179 splits the admin policy per write command and puts the published
// test first, so a published row costs no helper call. This suite pins both halves:
//   1. SPEED SHAPE: a SELECT plan never evaluates app_is_provider_admin, and the published EXISTS comes
//      before app_is_active_staff_of in the filter (OR arms run left to right and stop at the first true).
//   2. SAME ACCESS: published rows are public, a draft provider's rows are staff-only, writes stay
//      owner|admin only.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import postgres from 'postgres';
import type { Sql } from 'postgres';
import { makeTestSql, resetDb, seedUser, seedProvider, seedStaff, seedCapability } from './db';
import { MIGRATIONS_DIR } from './migrate';

const OWNER = { authUserId: 10, profileId: 10, username: 'biz_owner' };
const STAFF = { authUserId: 11, profileId: 11, username: 'biz_staff' };
const OUTSIDER = { authUserId: 20, profileId: 20, username: 'browser' };

const PUBLISHED = 1;
const DRAFT = 2;

const TABLES = ['provider_locations', 'provider_capabilities'] as const;

let raw: Sql;
let app: Sql;

function asApp<T>(userId: number | null, fn: (tx: Sql) => Promise<T>): Promise<T> {
  return app.begin(async (tx) => {
    await tx`select set_config('app.current_user_id', ${userId === null ? '' : String(userId)}, true)`;
    return fn(tx);
  });
}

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

afterEach(async () => {
  await resetDb(raw);
});

beforeEach(async () => {
  await seedUser(raw, OWNER);
  await seedUser(raw, STAFF);
  await seedUser(raw, OUTSIDER);
  for (const [id, status] of [
    [PUBLISHED, 'published'],
    [DRAFT, 'draft'],
  ] as const) {
    await seedProvider(raw, { providerId: id, ownerUserProfileId: OWNER.profileId, slug: `p-${id}`, status });
    await seedStaff(raw, { providerId: id, userProfileId: OWNER.profileId, role: 'owner' });
    await seedStaff(raw, { providerId: id, userProfileId: STAFF.profileId, role: 'staff' });
    await seedCapability(raw, { providerId: id, capability: 'vet' });
    await raw`insert into provider_locations (provider_id, name, lat, lng) values (${id}, ${`loc-${id}`}, -34.6, -58.4)`;
  }
});

describe('0179 speed shape: SELECT skips the admin helper and checks "published" first', () => {
  for (const table of TABLES) {
    it(`${table}: no FOR ALL policy, and the read filter tests the published provider before the staff helper`, async () => {
      const all = await raw`
        select policyname from pg_policies
        where schemaname = 'public' and tablename = ${table} and cmd = 'ALL'
      `;
      expect(all.map((r: any) => r.policyname)).toEqual([]);

      const plan = await asApp(OUTSIDER.profileId, async (tx) =>
        (await tx.unsafe(`explain (costs off) select * from ${table}`)).map((r: any) => r['QUERY PLAN']).join('\n'),
      );
      expect(plan).not.toContain('app_is_provider_admin');
      const filter = plan.split('\n').find((l) => l.includes('app_is_active_staff_of')) ?? '';
      expect(filter, plan).toMatch(/SubPlan|EXISTS/);
      const subplanAt = filter.search(/SubPlan|EXISTS/);
      expect(subplanAt, filter).toBeLessThan(filter.indexOf('app_is_active_staff_of'));
    });
  }
});

describe('0179 keeps the same access', () => {
  for (const table of TABLES) {
    it(`${table}: an outsider sees only the published provider's rows; staff see their draft too`, async () => {
      const outsider = await asApp(OUTSIDER.profileId, (tx) => tx.unsafe(`select provider_id from ${table} order by 1`));
      expect(outsider.map((r: any) => r.provider_id)).toEqual([PUBLISHED]);

      const anonymous = await asApp(null, (tx) => tx.unsafe(`select provider_id from ${table} order by 1`));
      expect(anonymous.map((r: any) => r.provider_id)).toEqual([PUBLISHED]);

      const staff = await asApp(STAFF.profileId, (tx) => tx.unsafe(`select provider_id from ${table} order by 1`));
      expect(staff.map((r: any) => r.provider_id)).toEqual([PUBLISHED, DRAFT]);
    });
  }

  it('provider_locations writes stay owner|admin only', async () => {
    // Plain staff and outsiders cannot add, edit or delete a location.
    for (const who of [STAFF.profileId, OUTSIDER.profileId]) {
      await expect(
        asApp(who, (tx) => tx`insert into provider_locations (provider_id, name) values (${PUBLISHED}, 'x')`),
      ).rejects.toThrow(/row-level security/);
      const upd = await asApp(who, (tx) => tx`update provider_locations set name = 'hijack' where provider_id = ${PUBLISHED} returning id`);
      expect(upd.length).toBe(0);
      const del = await asApp(who, (tx) => tx`delete from provider_locations where provider_id = ${PUBLISHED} returning id`);
      expect(del.length).toBe(0);
    }
    // The owner can.
    await asApp(OWNER.profileId, async (tx) => {
      await tx`insert into provider_locations (provider_id, name) values (${DRAFT}, 'second')`;
      const upd = await tx`update provider_locations set name = 'renamed' where provider_id = ${DRAFT} and name = 'second' returning id`;
      expect(upd.length).toBe(1);
      const del = await tx`delete from provider_locations where provider_id = ${DRAFT} and name = 'renamed' returning id`;
      expect(del.length).toBe(1);
    });
  });

  it('provider_capabilities writes stay owner|admin only', async () => {
    for (const who of [STAFF.profileId, OUTSIDER.profileId]) {
      await expect(
        asApp(who, (tx) => tx`insert into provider_capabilities (provider_id, capability) values (${PUBLISHED}, 'grooming')`),
      ).rejects.toThrow(/row-level security/);
      const del = await asApp(who, (tx) => tx`delete from provider_capabilities where provider_id = ${PUBLISHED} returning provider_id`);
      expect(del.length).toBe(0);
    }
    await asApp(OWNER.profileId, async (tx) => {
      await tx`insert into provider_capabilities (provider_id, capability) values (${PUBLISHED}, 'grooming')`;
      const del = await tx`delete from provider_capabilities where provider_id = ${PUBLISHED} and capability = 'grooming' returning provider_id`;
      expect(del.length).toBe(1);
    });
  });
});

describe('verify_0179.sql', () => {
  type Row = { ord: number; check_name: string; detail: string; status: string };
  const verifySql = readFileSync(join(MIGRATIONS_DIR, '..', 'verify_0179.sql'), 'utf8');

  // Run as the superuser inside a transaction that is always rolled back (like the SQL editor).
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

  it('every row reads PASS after the migrations', async () => {
    const rows = await run([]);
    expect(rows.length).toBe(8);
    expect(rows.filter((r) => r.status !== 'PASS'), JSON.stringify(rows)).toEqual([]);
  });

  it('reads FAIL on the pre-0179 policy shape (so the workflow does not skip it)', async () => {
    const rows = await run([
      `create policy provider_locations_admin_all on provider_locations for all using (app_is_provider_admin(provider_id))`,
      `drop policy provider_capabilities_read on provider_capabilities`,
      `create policy provider_capabilities_read on provider_capabilities for select using (app_is_active_staff_of(provider_id) or exists (select 1 from providers p where p.id = provider_id and p.status = 'published'))`,
    ]);
    const failed = rows.filter((r) => r.status === 'FAIL').map((r) => r.ord);
    expect(failed).toEqual(expect.arrayContaining([1, 6, 8]));
  });
});
