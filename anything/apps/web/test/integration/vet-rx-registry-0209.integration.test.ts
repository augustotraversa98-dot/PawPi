// 0209 — SIGTRAZAVET hand-off log (prescription_registry_submissions) + RVE columns, proven AS pawpi_app.
// Setup copied from prescriptions-rls (0053).
//
// prescriptions (0053) mirrors vet_notes integrity: the OWNER is READ-ONLY (never writes/forges);
// a provider staff member with the vet capability + access (grant or booking) INSERTs; there is NO
// provider UPDATE/DELETE policy — the refill decrement + cancel flow through SECURITY DEFINER
// helpers so clinical fields are never silently rewritten. rx_refill_requests: owner files on their
// own active Rx; the issuing vet decides via decide_rx_refill (which decrements refills).

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { inject } from 'vitest';
import postgres from 'postgres';
import type { Sql } from 'postgres';
import {
  makeTestSql, resetDb, seedOwnerWithPet, seedUser, seedProvider, seedStaff,
  seedCapability, seedGrant,
} from './db';

const O = { authUserId: 1, profileId: 1, username: 'ownero', petId: 1, petName: 'Rex' };
const V = { authUserId: 2, profileId: 2, username: 'vetv' };   // active staff of the VET provider
const Z = { authUserId: 3, profileId: 3, username: 'otherz' }; // staff of a DIFFERENT provider
const X = { authUserId: 4, profileId: 4, username: 'outsiderx' };
const VET_ID = 10;
const OTHER_ID = 11;
const RX_ID = 100;

let raw: Sql;
let app: Sql;

function asApp<T>(userId: number | null, fn: (tx: Sql) => Promise<T>): Promise<T> {
  return app.begin(async (tx) => {
    await tx`select set_config('app.current_user_id', ${userId === null ? '' : String(userId)}, true)`;
    return fn(tx);
  });
}
const ids = (rows: any[]) => rows.map((r: any) => r.id).sort((a, b) => a - b);

beforeAll(async () => {
  raw = makeTestSql();
  const url = new URL(inject('TEST_DATABASE_URL'));
  app = postgres({
    host: url.hostname, port: Number(url.port), database: url.pathname.replace(/^\//, ''),
    username: 'pawpi_app', password: 'pawpi_app', max: 1, onnotice: () => {},
  });
});
afterAll(async () => { await app.end(); await raw.end(); });
afterEach(async () => { await resetDb(raw); });

beforeEach(async () => {
  await seedOwnerWithPet(raw, O);
  await seedUser(raw, V);
  await seedUser(raw, Z);
  await seedUser(raw, X);
  await seedProvider(raw, { providerId: VET_ID, ownerUserProfileId: V.profileId, slug: 'vet-clinic', status: 'published' });
  await seedStaff(raw, { providerId: VET_ID, userProfileId: V.profileId, role: 'vet' });
  await seedCapability(raw, { providerId: VET_ID, capability: 'vet' });
  await seedGrant(raw, { petId: O.petId, ownerUserId: O.profileId, providerId: VET_ID, scopes: ['medical_read', 'medical_write'], status: 'active' });
  // a different provider Z is staff of
  await seedProvider(raw, { providerId: OTHER_ID, ownerUserProfileId: Z.profileId, slug: 'other-clinic', status: 'published' });
  await seedStaff(raw, { providerId: OTHER_ID, userProfileId: Z.profileId, role: 'vet' });
  await seedCapability(raw, { providerId: OTHER_ID, capability: 'vet' });
  // one Rx already issued by the vet provider
  await raw`
    insert into prescriptions (id, pet_id, owner_user_id, provider_id, drug_name, dose, frequency,
                               refills_authorized, refills_remaining, status)
    values (${RX_ID}, ${O.petId}, ${O.profileId}, ${VET_ID}, 'Amoxicillin', '250mg', 'BID', 2, 2, 'active')
  `;
});

const PAYLOAD = JSON.stringify({ schema: 'pawpi.rve.v1' });
const insertSub = (tx: Sql, over: Record<string, any> = {}) => {
  const v = { prescription_id: RX_ID, provider_id: VET_ID, owner_user_id: O.profileId, ...over };
  return tx`
    insert into prescription_registry_submissions
      (prescription_id, provider_id, owner_user_id, mode, status, idempotency_key, payload)
    values (${v.prescription_id}, ${v.provider_id}, ${v.owner_user_id}, 'mock', 'queued', gen_random_uuid(),
            ${PAYLOAD}::jsonb)
    returning id
  `;
};

describe('0209 — RVE columns on prescriptions', () => {
  it('existing prescriptions get a unique rx_uid; a vet issues with the RVE fields', async () => {
    const [row] = await raw`select rx_uid from prescriptions where id = ${RX_ID}`;
    expect(row.rx_uid).toMatch(/^[0-9a-f-]{36}$/);
    const created = await asApp(V.profileId, (tx) => tx`
      insert into prescriptions (pet_id, owner_user_id, provider_id, drug_name, dose, frequency, rve_type,
                                 product_gtin, prescriber_cuit, owner_doc_type, owner_doc_number)
      values (${O.petId}, ${O.profileId}, ${VET_ID}, 'Amoxicilina', '1', 'c/12 h', 'companion',
              '7790001000019', '20123456786', 'dni', '30123456')
      returning id, rx_uid
    `);
    expect(created).toHaveLength(1);
    expect(created[0].rx_uid).not.toBe(row.rx_uid);
  });

  it('DB checks reject a bad type, GTIN or CUIT', async () => {
    await expect(raw`update prescriptions set rve_type = 'nope' where id = ${RX_ID}`).rejects.toThrow();
    await expect(raw`update prescriptions set product_gtin = '12ab' where id = ${RX_ID}`).rejects.toThrow();
    await expect(raw`update prescriptions set prescriber_cuit = '123' where id = ${RX_ID}`).rejects.toThrow();
  });
});

describe('0209 — prescription_registry_submissions RLS', () => {
  it('the issuing vet inserts and updates; the owner reads only; others see nothing', async () => {
    const [sub] = await asApp(V.profileId, (tx) => insertSub(tx));
    const updated = await asApp(V.profileId, (tx) => tx`
      update prescription_registry_submissions set status = 'accepted', external_id = 'MOCK-1'
      where id = ${sub.id} returning id
    `);
    expect(updated).toHaveLength(1);

    await asApp(O.profileId, async (tx) => {
      expect(ids(await tx`select id from prescription_registry_submissions`)).toEqual([sub.id]);
      expect(await tx`update prescription_registry_submissions set status = 'cancelled' returning id`).toHaveLength(0);
    });
    await asApp(Z.profileId, async (tx) => expect(await tx`select id from prescription_registry_submissions`).toHaveLength(0));
    await asApp(X.profileId, async (tx) => expect(await tx`select id from prescription_registry_submissions`).toHaveLength(0));
    await asApp(null, async (tx) => expect(await tx`select id from prescription_registry_submissions`).toHaveLength(0));
  });

  it('the owner and other providers cannot create a hand-off row', async () => {
    await expect(asApp(O.profileId, (tx) => insertSub(tx))).rejects.toThrow(/row-level security/);
    await expect(asApp(Z.profileId, (tx) => insertSub(tx, { provider_id: OTHER_ID }))).rejects.toThrow(/row-level security/);
  });

  it('the vet cannot attribute the row to another provider or owner', async () => {
    await expect(asApp(V.profileId, (tx) => insertSub(tx, { provider_id: OTHER_ID }))).rejects.toThrow(/row-level security/);
    await expect(asApp(V.profileId, (tx) => insertSub(tx, { owner_user_id: X.profileId }))).rejects.toThrow(/row-level security/);
  });

  it('no delete for anyone through the app role', async () => {
    const [sub] = await asApp(V.profileId, (tx) => insertSub(tx));
    expect(await asApp(V.profileId, (tx) => tx`delete from prescription_registry_submissions where id = ${sub.id} returning id`)).toHaveLength(0);
  });
});
