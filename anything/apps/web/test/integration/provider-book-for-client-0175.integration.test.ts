// Migration 0175 — app_provider_book_for_client: a hand-added business appointment whose client is on
// PawPi becomes a confirmed booking on their pet, proven on the REAL tables AS pawpi_app.
//
//   A. Match: email (case/space-insensitive) + pet name picks the one pet; one pet + no name picks it;
//      the row is source='provider', booking_status='confirmed', and the owner sees it.
//   B. No match → NULL and nothing written: unknown email, unknown pet name, several pets and no name,
//      another owner's pet name, a family (non-owned) pet.
//   C. Gate: not staff / removed staff / another provider's staff → NULL, nothing written; a service of
//      another provider → NULL.
//   D. verify_0175.sql reads PASS on every row, and can fail.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import postgres from 'postgres';
import type { Sql } from 'postgres';
import {
  MIGRATIONS_DIR,
  makeTestSql,
  resetDb,
  seedUser,
  seedOwnerWithPet,
  seedProvider,
  seedStaff,
  seedService,
  seedCapability,
} from './db';

const BIZ1 = { authUserId: 10, profileId: 10, username: 'biz1' };
const FRONTDESK = { authUserId: 11, profileId: 11, username: 'frontdesk' };
const FORMER = { authUserId: 12, profileId: 12, username: 'former' };
const BIZ2 = { authUserId: 30, profileId: 30, username: 'biz2' };
const ANA = { authUserId: 40, profileId: 40, username: 'ana', petId: 400, petName: 'Mango' };
const BEA = { authUserId: 41, profileId: 41, username: 'bea', petId: 410, petName: 'Toby' };
const P1 = 1;
const P2 = 2;

let raw: Sql;
let app: Sql;

const migration = () => readFileSync(join(MIGRATIONS_DIR, '0175_provider_book_for_client.sql'), 'utf8');
const verify = () => readFileSync(join(MIGRATIONS_DIR, '..', 'verify_0175.sql'), 'utf8');

function asApp<T>(userId: number | null, fn: (tx: Sql) => Promise<T>): Promise<T> {
  return app.begin(async (tx) => {
    await tx`select set_config('app.current_user_id', ${userId === null ? '' : String(userId)}, true)`;
    return fn(tx as unknown as Sql);
  }) as Promise<T>;
}

const book = (
  as: number,
  { provider = P1, email, pet = null as string | null, service = null as number | null },
) =>
  asApp(as, async (tx) => {
    const [r] = await tx`
      select app_provider_book_for_client(
        ${provider}::int, ${email}::text, ${pet}::text, ${service}::int,
        '2026-07-01T13:00:00Z'::timestamptz, '2026-07-01T13:30:00Z'::timestamptz,
        '2026-07-01'::date, '10:00:00'::time, 'Checkup'::text, 'bring card'::text
      ) as id`;
    return r.id as number | null;
  });

const bookingCount = async () => Number((await raw`select count(*)::int as n from vet_appointments`)[0].n);

beforeAll(async () => {
  raw = makeTestSql();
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
  for (const u of [BIZ1, FRONTDESK, FORMER, BIZ2]) await seedUser(raw, u);
  await seedOwnerWithPet(raw, ANA);
  await seedOwnerWithPet(raw, BEA);
  await seedProvider(raw, { providerId: P1, ownerUserProfileId: BIZ1.profileId, slug: 'clinic-1' });
  await seedProvider(raw, { providerId: P2, ownerUserProfileId: BIZ2.profileId, slug: 'clinic-2' });
  await seedStaff(raw, { providerId: P1, userProfileId: BIZ1.profileId, role: 'owner' });
  await seedStaff(raw, { providerId: P1, userProfileId: FRONTDESK.profileId, role: 'staff' });
  await seedStaff(raw, { providerId: P1, userProfileId: FORMER.profileId, role: 'staff', status: 'removed' });
  await seedStaff(raw, { providerId: P2, userProfileId: BIZ2.profileId, role: 'owner' });
  await seedCapability(raw, { providerId: P1, capability: 'groomer' });
  await seedService(raw, { serviceId: 900, providerId: P1, name: 'Bath' });
  await seedService(raw, { serviceId: 901, providerId: P2, name: 'Other clinic' });
});

describe('A. a PawPi client is matched onto their pet', () => {
  it('email + pet name (any case / spaces) → a confirmed provider booking the owner sees', async () => {
    const id = await book(FRONTDESK.profileId, { email: '  ANA@Example.com ', pet: ' mango ', service: 900 });
    expect(id).toEqual(expect.any(Number));
    const [row] = await raw`select * from vet_appointments where id = ${id}`;
    expect(row).toMatchObject({
      pet_id: ANA.petId,
      owner_user_id: ANA.profileId,
      provider_id: P1,
      service_id: 900,
      capability: 'groomer',
      source: 'provider',
      booking_status: 'confirmed',
      status: 'scheduled',
      title: 'Checkup',
      notes: 'bring card',
    });
    const seen = await asApp(ANA.profileId, (tx) => tx`select id from vet_appointments where id = ${id}`);
    expect(seen).toHaveLength(1);
    const staffSees = await asApp(BIZ1.profileId, (tx) => tx`select id from vet_appointments where id = ${id}`);
    expect(staffSees).toHaveLength(1);
  });

  it('no pet name and exactly one pet → that pet', async () => {
    const id = await book(BIZ1.profileId, { email: 'ana@example.com' });
    const [row] = await raw`select pet_id from vet_appointments where id = ${id}`;
    expect(row.pet_id).toBe(ANA.petId);
  });

  it('several pets on one email: the typed name picks the right one', async () => {
    await raw`insert into pets (id, owner_user_id, name, handle) values (401, ${ANA.profileId}, 'Luna', 'ana-luna')`;
    const id = await book(BIZ1.profileId, { email: 'ana@example.com', pet: 'Luna' });
    const [row] = await raw`select pet_id from vet_appointments where id = ${id}`;
    expect(row.pet_id).toBe(401);
  });
});

describe('B. no single match → NULL, nothing written', () => {
  it.each([
    ['unknown email', { email: 'nobody@example.com', pet: 'Mango' }],
    ['unknown pet name', { email: 'ana@example.com', pet: 'Rex' }],
    ["another owner's pet name", { email: 'ana@example.com', pet: 'Toby' }],
    ['empty email', { email: '   ', pet: 'Mango' }],
  ])('%s', async (_label, args) => {
    expect(await book(BIZ1.profileId, args)).toBeNull();
    expect(await bookingCount()).toBe(0);
  });

  it('several pets and no name', async () => {
    await raw`insert into pets (id, owner_user_id, name, handle) values (401, ${ANA.profileId}, 'Luna', 'ana-luna')`;
    expect(await book(BIZ1.profileId, { email: 'ana@example.com' })).toBeNull();
    expect(await bookingCount()).toBe(0);
  });
});

describe('C. only active staff of that provider', () => {
  it.each([
    ['a pet owner (not staff)', BEA.profileId, P1],
    ['removed staff', FORMER.profileId, P1],
    ["another provider's owner", BIZ2.profileId, P1],
    ['no identity', null, P1],
  ])('%s → NULL', async (_label, as, provider) => {
    const id = await asApp(as as number | null, async (tx) => {
      const [r] = await tx`
        select app_provider_book_for_client(
          ${provider}::int, 'ana@example.com'::text, 'Mango'::text, null::int,
          '2026-07-01T13:00:00Z'::timestamptz, '2026-07-01T13:30:00Z'::timestamptz,
          '2026-07-01'::date, '10:00:00'::time, null::text, null::text
        ) as id`;
      return r.id;
    });
    expect(id).toBeNull();
    expect(await bookingCount()).toBe(0);
  });

  it("another provider's service → NULL", async () => {
    expect(await book(BIZ1.profileId, { email: 'ana@example.com', pet: 'Mango', service: 901 })).toBeNull();
    expect(await bookingCount()).toBe(0);
  });

  it('pawpi_app still cannot insert a booking onto someone else\'s pet directly', async () => {
    await expect(
      asApp(BIZ1.profileId, (tx) => tx`
        insert into vet_appointments (pet_id, owner_user_id, title, appointment_date, provider_id, capability, source, booking_status, status)
        values (${ANA.petId}, ${ANA.profileId}, 'x', '2026-07-01', ${P1}, 'vet', 'provider', 'confirmed', 'scheduled')`),
    ).rejects.toThrow(/row-level security/);
  });
});

describe('D. verify_0175.sql', () => {
  it('reads PASS on every row, also after re-applying 0175', async () => {
    await raw.unsafe(migration());
    const rows = (await raw.unsafe(verify())) as any[];
    expect(rows).toHaveLength(6);
    for (const r of rows) expect(r.status, `${r.check_name} :: ${r.detail}`).toBe('PASS');
  });

  it('can fail: a PUBLIC grant is flagged', async () => {
    const sig = 'integer, text, text, integer, timestamptz, timestamptz, date, time, text, text';
    try {
      await raw.unsafe(`grant execute on function app_provider_book_for_client(${sig}) to public;`);
      const rows = (await raw.unsafe(verify())) as any[];
      const failed = rows.filter((r) => r.status !== 'PASS').map((r) => r.check_name);
      expect(failed).toEqual(['no EXECUTE for PUBLIC / anon / authenticated']);
    } finally {
      await raw.unsafe(`revoke execute on function app_provider_book_for_client(${sig}) from public;`);
    }
  });
});
