// Migration 0183 — app_providers_busy_windows, the busy-time source for "free appointments on <day> near me"
// (GET /api/services/available), proven on the REAL tables AS pawpi_app.
//
//   A. A pet owner browsing sees ANOTHER owner's live booking as busy time (vet_appointments RLS hides the row
//      itself), plus the business's own calendar entries; cancelled bookings and deleted entries free the time.
//   B. Draft providers return nothing; only (provider_id, starts_at, ends_at, staff_user_id, source) is exposed.
//   C. verify_0183.sql reads PASS on every row.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import postgres from 'postgres';
import type { Sql } from 'postgres';
import { MIGRATIONS_DIR, makeTestSql, resetDb, seedUser, seedOwnerWithPet, seedProvider, seedGeneralBooking } from './db';

const BIZ1 = { authUserId: 10, profileId: 10, username: 'biz1' };
const BIZ2 = { authUserId: 11, profileId: 11, username: 'biz2' };
const ANA = { authUserId: 20, profileId: 20, username: 'ana', petId: 200, petName: 'Toby' };
const BEN = { authUserId: 21, profileId: 21, username: 'ben', petId: 210, petName: 'Luna' };
const PUBLISHED = 1;
const DRAFT = 2;
const FROM = '2026-12-11T00:00:00Z';
const TO = '2026-12-14T00:00:00Z';

let raw: Sql;
let app: Sql;

const migration = () => readFileSync(join(MIGRATIONS_DIR, '0183_provider_open_slot_search.sql'), 'utf8');
const verify = () => readFileSync(join(MIGRATIONS_DIR, '..', 'verify_0183.sql'), 'utf8');

function asApp<T>(userId: number | null, fn: (tx: Sql) => Promise<T>): Promise<T> {
  return app.begin(async (tx) => {
    await tx`select set_config('app.current_user_id', ${userId === null ? '' : String(userId)}, true)`;
    return fn(tx as unknown as Sql);
  }) as Promise<T>;
}

const busy = (tx: Sql) =>
  tx`select * from app_providers_busy_windows(${[PUBLISHED, DRAFT]}::int[], ${FROM}, ${TO}) order by provider_id, starts_at`;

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
  for (const u of [BIZ1, BIZ2]) await seedUser(raw, u);
  for (const o of [ANA, BEN]) await seedOwnerWithPet(raw, o);
  await seedProvider(raw, { providerId: PUBLISHED, ownerUserProfileId: BIZ1.profileId, slug: 'open-vet', status: 'published' });
  await seedProvider(raw, { providerId: DRAFT, ownerUserProfileId: BIZ2.profileId, slug: 'draft-vet', status: 'draft' });
  // Ben booked Saturday 09:00-10:00 (Buenos Aires) at the published vet.
  await seedGeneralBooking(raw, {
    apptId: 900, petId: BEN.petId, ownerUserId: BEN.profileId, providerId: PUBLISHED, capability: 'vet',
    startAt: '2026-12-12T12:00:00Z', endAt: '2026-12-12T13:00:00Z', bookingStatus: 'confirmed',
  });
  // A cancelled booking frees its time.
  await seedGeneralBooking(raw, {
    apptId: 901, petId: BEN.petId, ownerUserId: BEN.profileId, providerId: PUBLISHED, capability: 'vet',
    startAt: '2026-12-12T15:00:00Z', endAt: '2026-12-12T16:00:00Z', bookingStatus: 'cancelled',
  });
  // The business blocked 11:00-12:00 by hand; a deleted entry frees its time.
  await raw`insert into provider_calendar_entries (provider_id, kind, starts_at, ends_at)
            values (${PUBLISHED}, 'block', '2026-12-12T14:00:00Z', '2026-12-12T15:00:00Z')`;
  await raw`insert into provider_calendar_entries (provider_id, kind, starts_at, ends_at, deleted_at)
            values (${PUBLISHED}, 'block', '2026-12-12T17:00:00Z', '2026-12-12T18:00:00Z', now())`;
  // The draft provider's busy time must never be exposed.
  await raw`insert into provider_calendar_entries (provider_id, kind, starts_at, ends_at)
            values (${DRAFT}, 'block', '2026-12-12T12:00:00Z', '2026-12-12T13:00:00Z')`;
});

describe('A. busy time across owners', () => {
  it("Ana cannot read Ben's booking row, but its time comes back busy", async () => {
    const rows = await asApp(ANA.profileId, (tx) => tx`select id from vet_appointments where provider_id = ${PUBLISHED}`);
    expect(rows).toHaveLength(0);

    const windows = await asApp(ANA.profileId, busy);
    expect(windows.map((w) => [w.provider_id, new Date(w.starts_at).toISOString()])).toEqual([
      [PUBLISHED, '2026-12-12T12:00:00.000Z'],
      [PUBLISHED, '2026-12-12T14:00:00.000Z'],
    ]);
  });
});

describe('B. what is exposed', () => {
  it('only time ranges (+ staff id and source), never owner/pet/notes, and nothing for a draft provider', async () => {
    const windows = await asApp(ANA.profileId, busy);
    for (const w of windows) {
      expect(Object.keys(w).sort()).toEqual(['ends_at', 'provider_id', 'source', 'staff_user_id', 'starts_at']);
    }
    expect(windows.map((w) => w.source)).toEqual(['booking', 'calendar']);
    expect(windows.some((w) => w.provider_id === DRAFT)).toBe(false);
  });
});

describe('C. verify_0183.sql', () => {
  it('every row reads PASS', async () => {
    const rows = await raw.unsafe(verify());
    expect(rows.length).toBe(5);
    for (const r of rows) expect(`${r.ord} ${r.check_name}: ${r.status} (${r.detail})`).toMatch(/: PASS \(/);
  });
});
