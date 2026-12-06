// 0171 resets existing meal/walk reminders to NOT urgent (from #1008 an urgent reminder breaks through Do Not
// Disturb, and the switch used to default to ON). Proves: meal/walk flags (row + every schedule item) go false,
// health reminders and soft-deleted rows are untouched, a re-run is a no-op, and verify_0171.sql reads PASS.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import { makeTestSql, resetDb, seedOwnerWithPet } from './db';
import { MIGRATIONS_DIR } from './migrate';

const migration = readFileSync(join(MIGRATIONS_DIR, '0171_reset_meal_walk_urgent.sql'), 'utf8');
const verifySql = readFileSync(join(MIGRATIONS_DIR, '..', 'verify_0171.sql'), 'utf8');

let raw: Sql;
beforeAll(async () => {
  raw = makeTestSql();
  await resetDb(raw);
  await seedOwnerWithPet(raw, { authUserId: 71, profileId: 71, username: 'urgent', petId: 71, petName: 'Judy' });
  const meals = JSON.stringify([
    { name: 'Breakfast', time: '08:00', timeSensitive: true },
    { name: 'Dinner', time: '20:00', timeSensitive: false },
  ]);
  const walks = JSON.stringify([{ name: 'Morning walk', time: '07:30', timeSensitive: true }]);
  await raw.unsafe(`
    insert into routines (id, pet_id, owner_user_id, routine_type, title, time_sensitive, feeding_schedule, walk_schedule, deleted_at) values
      (7101, 71, 71, 'feeding',    'meals',   true,  '${meals}'::jsonb, null, null),
      (7102, 71, 71, 'walk',       'walks',   true,  null, '${walks}'::jsonb, null),
      (7103, 71, 71, 'medication', 'meds',    true,  null, null, null),
      (7104, 71, 71, 'feeding',    'deleted', true,  '${meals}'::jsonb, null, now())
  `);
});
afterAll(async () => {
  await resetDb(raw);
  await raw.end();
});

type Row = { ord: number; check_name: string; detail: string; status: string };

describe('0171 reset meal/walk urgent', () => {
  it('verify_0171 fails before the reset', async () => {
    const rows = await raw.unsafe<Row[]>(verifySql);
    expect(rows.map((r) => r.status)).toEqual(['FAIL', 'FAIL']);
  });

  it('resets meals and walks only, keeping item order and other keys', async () => {
    await raw.unsafe(migration);
    const rows = await raw`select id, time_sensitive, feeding_schedule, walk_schedule from routines order by id`;
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(byId[7101].time_sensitive).toBe(false);
    expect(byId[7101].feeding_schedule).toEqual([
      { name: 'Breakfast', time: '08:00', timeSensitive: false },
      { name: 'Dinner', time: '20:00', timeSensitive: false },
    ]);
    expect(byId[7102].time_sensitive).toBe(false);
    expect(byId[7102].walk_schedule).toEqual([{ name: 'Morning walk', time: '07:30', timeSensitive: false }]);
    expect(byId[7103].time_sensitive).toBe(true); // health reminder untouched
    expect(byId[7104].time_sensitive).toBe(true); // soft-deleted untouched
    expect(byId[7104].feeding_schedule[0].timeSensitive).toBe(true);
  });

  it('is a no-op on re-run and verify_0171 reads PASS', async () => {
    const before = await raw`select id, updated_at from routines order by id`;
    await raw.unsafe(migration);
    const after = await raw`select id, updated_at from routines order by id`;
    expect(after).toEqual(before);
    const rows = await raw.unsafe<Row[]>(verifySql);
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(`${r.ord} ${r.check_name}: ${r.status} (${r.detail})`).toMatch(/: PASS \(/);
  });
});
