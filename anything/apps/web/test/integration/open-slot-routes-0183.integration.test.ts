// Tats (2026-12-09): "you don't see others' bookings, but the business availability is updated based on the
// real slots — if they got a booking it appears as not available, without showing who has that date."
//
// Proven through the ACTUAL wrapped handlers AS pawpi_app on real Postgres, with 0183 applied: Ben books
// 09:00; Ana (another owner) then sees 09:00 as taken in the slot picker, in the "free on" search and at
// booking time (409), and nothing about Ben's booking reaches her.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { inject } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Sql } from 'postgres';
import { MIGRATIONS_DIR, makeTestSql, resetDb, seedOwnerWithPet, seedUser, seedProvider, seedGeneralBooking } from './db';

const authState = vi.hoisted(() => ({ session: null as any }));
vi.mock('@/auth', () => ({ auth: async () => authState.session }));

type Handler = (request: Request, ctx?: any) => Promise<Response>;
let raw: Sql;
let appSql: any;
let availabilityGET: Handler;
let availableGET: Handler;
let bookPOST: Handler;

const ANA = { authUserId: 20, profileId: 20, username: 'ana', petId: 200, petName: 'Toby' };
const BEN = { authUserId: 21, profileId: 21, username: 'ben', petId: 210, petName: 'Luna' };
const BIZ = { authUserId: 10, profileId: 10, username: 'biz' };
const PROVIDER_ID = 100;
const DATE = '2099-07-01'; // a far-future Wednesday → weekday 2 (past slots are hidden/refused)
const PARAMS = { params: { id: String(PROVIDER_ID) } };

const asAna = () => {
  authState.session = { user: { id: ANA.authUserId, email: 'ana@example.com', name: 'Ana' } };
};

beforeAll(async () => {
  raw = makeTestSql();
  await raw.unsafe(readFileSync(join(MIGRATIONS_DIR, '0183_provider_open_slot_search.sql'), 'utf8'));
  const url = new URL(inject('TEST_DATABASE_URL'));
  url.username = 'pawpi_app';
  url.password = 'pawpi_app';
  process.env.DATABASE_URL = url.toString();
  process.env.DATABASE_SSL = 'disable';
  appSql = (await import('@/app/api/utils/sql')).default;
  availabilityGET = (await import('@/app/api/providers/[id]/availability/route')).GET as Handler;
  availableGET = (await import('@/app/api/services/available/route')).GET as Handler;
  bookPOST = (await import('@/app/api/providers/[id]/book/route')).POST as Handler;
});

afterAll(async () => {
  await appSql.end?.();
  await raw.end();
});

afterEach(async () => {
  await resetDb(raw);
  authState.session = null;
});

beforeEach(async () => {
  await seedUser(raw, BIZ);
  for (const o of [ANA, BEN]) await seedOwnerWithPet(raw, o);
  await seedProvider(raw, { providerId: PROVIDER_ID, ownerUserProfileId: BIZ.profileId, slug: 'open-vet', status: 'published' });
  await raw`update providers set time_zone = 'UTC' where id = ${PROVIDER_ID}`;
  await raw`insert into provider_capabilities (provider_id, capability) values (${PROVIDER_ID}, 'vet')`;
  await raw`
    insert into provider_availability (provider_id, staff_user_id, capability, weekday, start_time, end_time, slot_minutes, active)
    values (${PROVIDER_ID}, null, null, 2, '09:00', '10:00', 30, true)
  `;
  await seedGeneralBooking(raw, {
    apptId: 900, petId: BEN.petId, ownerUserId: BEN.profileId, providerId: PROVIDER_ID, capability: 'vet',
    startAt: `${DATE}T09:00:00Z`, endAt: `${DATE}T09:30:00Z`, bookingStatus: 'confirmed',
  });
});

describe("another owner's booking shows as taken, never as who", () => {
  it('slot picker: 09:00 is gone, 09:30 is open', async () => {
    asAna();
    const res = await availabilityGET(new Request(`http://localhost/api/providers/100/availability?from=${DATE}`), PARAMS);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.availability[0].slots.map((s: any) => s.start)).toEqual([`${DATE}T09:30:00.000Z`]);
    expect(JSON.stringify(body)).not.toMatch(/Luna|ben|900/);
  });

  it('"free on" search: the business is listed with only 09:30', async () => {
    asAna();
    const res = await availableGET(new Request(`http://localhost/api/services/available?date=${DATE}&category=vet`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items).toHaveLength(1);
    expect(body.items[0].next_slots.map((s: any) => s.start)).toEqual([`${DATE}T09:30:00.000Z`]);
    expect(JSON.stringify(body)).not.toMatch(/Luna|"ben"/);
  });

  it('booking 09:00 is refused (409); 09:30 books', async () => {
    asAna();
    const taken = await bookPOST(
      new Request('http://localhost/api/providers/100/book', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ petId: ANA.petId, appointment_date: DATE, appointment_time: '09:00', capability: 'vet' }),
      }),
      PARAMS,
    );
    expect(taken.status).toBe(409);
    const free = await bookPOST(
      new Request('http://localhost/api/providers/100/book', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ petId: ANA.petId, appointment_date: DATE, appointment_time: '09:30', capability: 'vet' }),
      }),
      PARAMS,
    );
    expect(free.status).toBe(201);
  });
});
