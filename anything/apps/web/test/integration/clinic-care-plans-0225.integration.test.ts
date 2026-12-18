// Migration 0225 on real Postgres: a clinic writes a reminder on a patient it imported, it waits, and the owner who
// accepts that patient's history delivers it as an ordinary vet care plan they still accept or decline.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import { MIGRATIONS_DIR, makeTestSql, resetDb, seedProvider, seedStaff, seedUser } from './db';

const VET = 10;
const OTHER_VET = 11;
const ANA = 20;
const BETO = 21;
const CLINIC = 1;
const OTHER_CLINIC = 2;

let raw: Sql;

/** Queries as that account, with the app's own role. */
const as = async (user: number | null, query: (tx: any) => any) =>
  await raw.begin(async (tx) => {
    await tx`set local role pawpi_app`;
    await tx`select set_config('app.current_user_id', ${user === null ? '' : String(user)}, true)`;
    return await query(tx);
  });

const write = (user: number, patient = 500, clinic = CLINIC) =>
  as(user, (tx) => tx`
    insert into clinic_care_plans (provider_id, patient_id, created_by_user_id, title, dose, times, duration_days, start_date)
    values (${clinic}, ${patient}, ${user}, 'Amoxicilina', '250 mg', '{08:00,20:00}', 7, current_date - 3)
    returning id`);
const deliver = async (user: number | null, patient = 500) =>
  (await as(user, (tx) => tx`select * from app_clinic_deliver_care_plans(${patient}) as id`)).map((r: any) => r.id);
const link = async () => {
  await raw`insert into pets (id, owner_user_id, name, species) values (900, ${ANA}, 'Mango', 'dog')`;
  await raw`update clinic_patients set pet_id = 900, claimed_at = now() where id = 500`;
};

beforeAll(() => {
  raw = makeTestSql();
});
afterAll(async () => {
  await resetDb(raw);
  await raw.end();
});
beforeEach(async () => {
  await resetDb(raw);
  for (const [id, username] of [[VET, 'vet'], [OTHER_VET, 'otro'], [ANA, 'ana'], [BETO, 'beto']] as const)
    await seedUser(raw, { authUserId: id, profileId: id, username });
  await seedProvider(raw, { providerId: CLINIC, ownerUserProfileId: VET, slug: 'patitas', status: 'published' });
  await seedStaff(raw, { providerId: CLINIC, userProfileId: VET, role: 'owner' });
  await seedProvider(raw, { providerId: OTHER_CLINIC, ownerUserProfileId: OTHER_VET, slug: 'huellas', status: 'published' });
  await seedStaff(raw, { providerId: OTHER_CLINIC, userProfileId: OTHER_VET, role: 'owner' });
  await raw`insert into clinic_clients (id, provider_id, name) values (100, ${CLINIC}, 'Ana')`;
  await raw`insert into clinic_patients (id, provider_id, client_id, name, species_key) values (500, ${CLINIC}, 100, 'Mango', 'dog')`;
});

describe('a reminder on an imported patient', () => {
  it('is written and read by the clinic only', async () => {
    await write(VET);
    expect(await as(VET, (tx) => tx`select title, status from clinic_care_plans`)).toEqual([{ title: 'Amoxicilina', status: 'pending' }]);
    expect(await as(OTHER_VET, (tx) => tx`select id from clinic_care_plans`)).toEqual([]);
    expect(await as(ANA, (tx) => tx`select id from clinic_care_plans`)).toEqual([]);
    await expect(write(OTHER_VET)).rejects.toThrow(/row-level security/);
    await expect(write(OTHER_VET, 500, OTHER_CLINIC)).rejects.toThrow(/row-level security/); // not its patient
  });

  it('waits until the owner\'s pet is linked, then only that owner delivers it, once', async () => {
    await write(VET);
    expect(await deliver(ANA)).toEqual([]); // not linked yet
    await link();
    expect(await deliver(BETO)).toEqual([]);
    expect(await deliver(null)).toEqual([]);
    const [id] = await deliver(ANA);
    const [plan] = await raw`select pet_id, owner_user_id, provider_id, status, times, duration_days, start_date = current_date as today
                             from vet_care_plans where id = ${id}`;
    expect(plan).toMatchObject({ pet_id: 900, owner_user_id: ANA, provider_id: CLINIC, status: 'waiting', duration_days: 7, today: true });
    expect(plan.times).toEqual(['08:00', '20:00']);
    expect(await as(VET, (tx) => tx`select status, sent_plan_id from clinic_care_plans`)).toEqual([{ status: 'sent', sent_plan_id: id }]);
    expect(await deliver(ANA)).toEqual([]);
  });

  it('is not delivered when the clinic took it back', async () => {
    const [{ id }] = await write(VET);
    await as(VET, (tx) => tx`update clinic_care_plans set status = 'withdrawn' where id = ${id}`);
    await link();
    expect(await deliver(ANA)).toEqual([]);
  });
});

it('can be undone, and applied again', async () => {
  await write(VET);
  const file = (path: string) => readFileSync(join(MIGRATIONS_DIR, path), 'utf8');
  await raw.unsafe(file('../rollback_0225.sql'));
  expect((await raw`select to_regclass('clinic_care_plans') as t`)[0].t).toBeNull();
  await raw.unsafe(file('0225_clinic_care_plans.sql'));
  const rows = await raw.unsafe(file('../verify_0225.sql'));
  expect(rows.filter((r: any) => r.status !== 'PASS')).toEqual([]);
});
