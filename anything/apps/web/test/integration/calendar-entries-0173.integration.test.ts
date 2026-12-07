// Migration 0173 — the business calendar's hand-added appointments and blocks, proven on the REAL tables AS pawpi_app.
//
//   A. RLS: active staff of the provider (any role) read and write its entries; another provider, a removed staff
//      member and an outsider see 0 and can't write.
//   B. app_provider_busy_windows (public availability / book 409 source) now also returns live entries; a deleted
//      entry frees the time again; still only time ranges.
//   C. notifications accept booking_rescheduled.
//   D. verify_0173.sql reads PASS on every row (also after re-applying), and can fail.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import postgres from 'postgres';
import type { Sql } from 'postgres';
import { MIGRATIONS_DIR, makeTestSql, resetDb, seedUser, seedProvider, seedStaff } from './db';

const OWNER1 = { authUserId: 10, profileId: 10, username: 'biz1' };
const FRONTDESK = { authUserId: 11, profileId: 11, username: 'frontdesk' };
const FORMER = { authUserId: 12, profileId: 12, username: 'former' };
const OUTSIDER = { authUserId: 13, profileId: 13, username: 'outsider' };
const OWNER2 = { authUserId: 30, profileId: 30, username: 'biz2' };
const P1 = 1;
const P2 = 2;

let raw: Sql;
let app: Sql;

const migration = () => readFileSync(join(MIGRATIONS_DIR, '0173_provider_calendar_entries.sql'), 'utf8');
const verify = () => readFileSync(join(MIGRATIONS_DIR, '..', 'verify_0173.sql'), 'utf8');

function asApp<T>(userId: number | null, fn: (tx: Sql) => Promise<T>): Promise<T> {
  return app.begin(async (tx) => {
    await tx`select set_config('app.current_user_id', ${userId === null ? '' : String(userId)}, true)`;
    return fn(tx as unknown as Sql);
  }) as Promise<T>;
}

const addEntry = (tx: Sql, providerId: number, kind = 'appointment', starts = '2026-07-01T13:00:00Z', ends = '2026-07-01T13:30:00Z') =>
  tx`insert into provider_calendar_entries (provider_id, kind, starts_at, ends_at, pet_name)
     values (${providerId}, ${kind}, ${starts}, ${ends}, 'Toby') returning id`;

beforeAll(async () => {
  raw = makeTestSql();
  // Other files re-apply older migrations on the shared database (0064 / 0154): put 0173 back on top.
  await raw.unsafe(migration());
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
  for (const u of [OWNER1, FRONTDESK, FORMER, OUTSIDER, OWNER2]) await seedUser(raw, u);
  await seedProvider(raw, { providerId: P1, ownerUserProfileId: OWNER1.profileId, slug: 'clinic-1' });
  await seedProvider(raw, { providerId: P2, ownerUserProfileId: OWNER2.profileId, slug: 'clinic-2' });
  await seedStaff(raw, { providerId: P1, userProfileId: OWNER1.profileId, role: 'owner' });
  await seedStaff(raw, { providerId: P1, userProfileId: FRONTDESK.profileId, role: 'staff' });
  await seedStaff(raw, { providerId: P1, userProfileId: FORMER.profileId, role: 'staff', status: 'removed' });
  await seedStaff(raw, { providerId: P2, userProfileId: OWNER2.profileId, role: 'owner' });
});

describe('A. RLS on provider_calendar_entries', () => {
  it('owner and front desk add, read, move and remove; others see nothing', async () => {
    const [{ id }] = await asApp(FRONTDESK.profileId, (tx) => addEntry(tx, P1));
    await asApp(OWNER1.profileId, (tx) => addEntry(tx, P1, 'block'));

    expect(await asApp(OWNER1.profileId, (tx) => tx`select id from provider_calendar_entries`)).toHaveLength(2);
    expect(await asApp(FRONTDESK.profileId, (tx) => tx`select id from provider_calendar_entries`)).toHaveLength(2);
    for (const who of [OWNER2, FORMER, OUTSIDER]) {
      expect(await asApp(who.profileId, (tx) => tx`select id from provider_calendar_entries`)).toHaveLength(0);
    }
    expect(await asApp(null, (tx) => tx`select id from provider_calendar_entries`)).toHaveLength(0);

    const moved = await asApp(FRONTDESK.profileId, (tx) =>
      tx`update provider_calendar_entries set starts_at = '2026-07-01T14:00:00Z', ends_at = '2026-07-01T14:30:00Z'
         where id = ${id} returning id`,
    );
    expect(moved).toHaveLength(1);
    // Another business can't touch it.
    expect(
      await asApp(OWNER2.profileId, (tx) => tx`update provider_calendar_entries set notes = 'x' where id = ${id} returning id`),
    ).toHaveLength(0);
  });

  it('nobody outside the provider can insert for it, nor move a row to another provider', async () => {
    for (const who of [OWNER2, FORMER, OUTSIDER]) {
      await expect(asApp(who.profileId, (tx) => addEntry(tx, P1))).rejects.toThrow();
    }
    const [{ id }] = await asApp(OWNER1.profileId, (tx) => addEntry(tx, P1));
    await expect(
      asApp(OWNER1.profileId, (tx) => tx`update provider_calendar_entries set provider_id = ${P2} where id = ${id}`),
    ).rejects.toThrow();
  });

  it('kind and range are checked by the database', async () => {
    await expect(asApp(OWNER1.profileId, (tx) => addEntry(tx, P1, 'party'))).rejects.toThrow(/kind_check/);
    await expect(
      asApp(OWNER1.profileId, (tx) => addEntry(tx, P1, 'block', '2026-07-01T14:00:00Z', '2026-07-01T13:00:00Z')),
    ).rejects.toThrow(/range_check/);
  });
});

describe('B. busy windows include the business entries', () => {
  const windows = (from: string, to: string) =>
    asApp(OUTSIDER.profileId, (tx) =>
      tx`select starts_at, ends_at from app_provider_busy_windows(${P1}, ${from}::timestamptz, ${to}::timestamptz)`,
    );

  it('a block or a hand-added appointment makes the time busy for PawPi booking; deleting frees it', async () => {
    const [{ id }] = await asApp(OWNER1.profileId, (tx) =>
      addEntry(tx, P1, 'block', '2026-07-01T15:00:00Z', '2026-07-01T16:00:00Z'),
    );
    await asApp(OWNER1.profileId, (tx) => addEntry(tx, P1, 'appointment', '2026-07-01T17:00:00Z', '2026-07-01T17:30:00Z'));

    const all = await windows('2026-07-01T00:00:00Z', '2026-07-02T00:00:00Z');
    expect(all).toHaveLength(2);
    expect(Object.keys(all[0]).sort()).toEqual(['ends_at', 'starts_at']);
    expect(await windows('2026-07-01T15:30:00Z', '2026-07-01T15:45:00Z')).toHaveLength(1);
    expect(await windows('2026-07-01T16:00:00Z', '2026-07-01T17:00:00Z')).toHaveLength(0);
    // Another provider's calendar is unaffected.
    expect(
      await asApp(null, (tx) =>
        tx`select * from app_provider_busy_windows(${P2}, '2026-07-01T00:00:00Z'::timestamptz, '2026-07-02T00:00:00Z'::timestamptz)`,
      ),
    ).toHaveLength(0);

    await asApp(OWNER1.profileId, (tx) => tx`update provider_calendar_entries set deleted_at = now() where id = ${id}`);
    expect(await windows('2026-07-01T15:30:00Z', '2026-07-01T15:45:00Z')).toHaveLength(0);
  });
});

describe('C. notification type', () => {
  it('booking_rescheduled is accepted', async () => {
    const rows = await raw`
      insert into notifications (recipient_user_id, actor_user_id, type, subject_ref, body)
      values (${OUTSIDER.profileId}, ${OWNER1.profileId}, 'booking_rescheduled', '55', '{}')
      returning id
    `;
    expect(rows[0].id).toBeTruthy();
  });
});

describe('D. verify_0173.sql', () => {
  it('reads PASS on every row, also after re-applying 0173', async () => {
    await raw.unsafe(migration());
    const rows = (await raw.unsafe(verify())) as any[];
    expect(rows).toHaveLength(7);
    for (const r of rows) expect(r.status, `${r.check_name} :: ${r.detail}`).toBe('PASS');
  });

  it('can fail: a second policy and a PUBLIC grant are flagged', async () => {
    try {
      await raw.unsafe(`
        create policy provider_calendar_entries_open on provider_calendar_entries for select using (true);
        grant execute on function app_provider_busy_windows(integer, timestamptz, timestamptz) to public;
      `);
      const rows = (await raw.unsafe(verify())) as any[];
      const failed = rows.filter((r) => r.status !== 'PASS').map((r) => r.check_name);
      expect(failed).toEqual([
        'policy: provider_calendar_entries_staff_all (FOR ALL, active staff)',
        'app_provider_busy_windows: definer + search_path + includes entries + grants',
      ]);
    } finally {
      await raw.unsafe(`
        drop policy if exists provider_calendar_entries_open on provider_calendar_entries;
        revoke execute on function app_provider_busy_windows(integer, timestamptz, timestamptz) from public;
      `);
    }
  });
});
