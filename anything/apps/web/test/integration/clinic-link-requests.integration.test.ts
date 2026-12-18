// Vet B asks, the family decides (migration 0222), against real Postgres AS pawpi_app: real functions, real RLS.
//
// The case Tats described: Vet A invited the family and the pet's history is already theirs. Then Vet B imports their
// own file and has the same animal in front of them. Vet B cannot link anything by itself — it asks, the request lands
// in the family's bell, and the family says which of their pets it is.
//
// One test per way two families, two pets or two clinics could get mixed up.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, inject } from 'vitest';
import postgres from 'postgres';
import type { Sql } from 'postgres';
import { makeTestSql, resetDb, seedProvider, seedStaff, seedUser } from './db';
import { restoreLatestNotificationTypes } from './migrate';

const authState = vi.hoisted(() => ({ session: null as any }));
vi.mock('@/auth', () => ({ auth: async () => authState.session }));

const VET = 10; // owner of clinic A
const VET2 = 11; // owner of clinic B
const ANA = 20; // the family: her account holds the e-mail the clinics have
const BETO = 21; // somebody else
const CLINIC = 1;
const CLINIC2 = 2;

let raw: Sql;
let app: Sql;
let api: any;
let appSql: any;

/** The same answer the browser gets: through the real route handlers, as a signed-in user. */
const as = (id: number | null) => {
  authState.session = id === null ? null : { user: { id, name: `user ${id}` } };
};
const call = async (method: string, path: string, body?: unknown) => {
  const res = await api.request(path, {
    method,
    headers: { 'content-type': 'application/json', 'accept-language': 'es-AR' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  let data: any = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* a page */
  }
  return { status: res.status, data };
};

/** Run as a signed-in app user, the way a route does. */
function asApp<T>(userId: number | null, fn: (tx: Sql) => Promise<T>): Promise<T> {
  return app.begin(async (tx) => {
    await tx`select set_config('app.current_user_id', ${userId === null ? '' : String(userId)}, true)`;
    return fn(tx);
  });
}

const ask = (user: number, provider: number, patientId: number) =>
  asApp(user, async (tx) => (await tx`select app_clinic_link_request(${provider}, ${patientId}) as r`)[0].r as any);
const cancel = (user: number, requestId: number) =>
  asApp(user, async (tx) => (await tx`select app_clinic_link_cancel(${requestId}) as r`)[0].r as any);
const pending = (user: number) =>
  asApp(user, async (tx) => (await tx`select app_clinic_link_pending() as r`)[0].r as any[]);
const decide = (user: number, requestId: number, petId: number | null, accept: boolean) =>
  asApp(user, async (tx) => (await tx`select app_clinic_link_decide(${requestId}, ${petId}, ${accept}) as r`)[0].r as any);

const verified = (id: number) => raw`update auth_users set "emailVerified" = now() where id = ${id}`;
const client = (id: number, name: string, email: string | null, provider = CLINIC) =>
  raw`insert into clinic_clients (id, provider_id, name, email) values (${id}, ${provider}, ${name}, ${email})`;
const patient = (id: number, clientId: number, name: string, extra: Record<string, unknown> = {}, provider = CLINIC) =>
  raw`insert into clinic_patients ${raw({ id, provider_id: provider, client_id: clientId, name, species_key: 'dog', ...extra })}`;
const linkOf = async (patientId: number) =>
  (await raw`select pet_id, claimed_at from clinic_patients where id = ${patientId}`)[0];
const bell = async (userId: number) =>
  await raw`select type, subject_ref, body from notifications where recipient_user_id = ${userId} order by id`;

beforeAll(async () => {
  raw = makeTestSql();
  // Other files in the shard re-apply an older migration on the shared cluster, which rewrites
  // notifications_type_check with the list that migration knew — without clinic_link_request. Put the newest
  // list back before the bell is rung (migrate.ts).
  await restoreLatestNotificationTypes(raw);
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
  const appUrl = new URL(inject('TEST_DATABASE_URL'));
  appUrl.username = 'pawpi_app';
  appUrl.password = 'pawpi_app';
  process.env.DATABASE_URL = appUrl.toString();
  process.env.DATABASE_SSL = 'disable';
  process.env.AUTH_SECRET = process.env.AUTH_SECRET || 'test-secret-for-signing';
  ({ api } = (await import('../../__create/route-builder')) as any);
  appSql = ((await import('@/app/api/utils/sql')) as any).default;
});

afterAll(async () => {
  await appSql?.end?.();
  await app.end();
  await resetDb(raw);
  await raw.end();
});

beforeEach(async () => {
  await resetDb(raw);
  await seedUser(raw, { authUserId: VET, profileId: VET, username: 'vet', fullName: 'Augusto Pérez' });
  await seedUser(raw, { authUserId: VET2, profileId: VET2, username: 'vet2', fullName: 'Carla Ruiz' });
  await seedUser(raw, { authUserId: ANA, profileId: ANA, username: 'ana' });
  await seedUser(raw, { authUserId: BETO, profileId: BETO, username: 'beto' });
  await verified(ANA);
  await verified(BETO);
  for (const [provider, vet, slug] of [
    [CLINIC, VET, 'patitas'],
    [CLINIC2, VET2, 'huellas'],
  ] as const) {
    await seedProvider(raw, { providerId: provider, ownerUserProfileId: vet, slug, status: 'published' });
    await seedStaff(raw, { providerId: provider, userProfileId: vet, role: 'owner' });
  }
  await raw`update providers set name = 'Vet Patitas Felices' where id = ${CLINIC}`;
  await raw`update providers set name = 'Huellas' where id = ${CLINIC2}`;
  // Clinic A already knows Ana (the e-mail her account holds), and has her dog Mango.
  await client(100, 'Ana Gómez', 'ana@example.com');
  await patient(500, 100, 'Mango');
  // Ana's own pet in PawPi, from clinic A's earlier invitation.
  await raw`insert into pets (id, owner_user_id, name, species) values (9000, ${ANA}, 'Mango', 'dog')`;
});

describe('the clinic asks and the family decides', () => {
  it('asks, rings the family, and accepting links that pet to that clinic', async () => {
    const asked = await ask(VET, CLINIC, 500);
    expect(asked).toMatchObject({ result: 'asked' });

    expect(await bell(ANA)).toMatchObject([
      { type: 'clinic_link_request', subject_ref: String(asked.request_id) },
    ]);
    expect((await bell(ANA))[0].body).toContain('Vet Patitas Felices');
    expect((await bell(ANA))[0].body).toContain('Mango');

    // The bell opens on the clinic's name, the pet as the clinic writes it, and Ana's own pets.
    const inbox = await pending(ANA);
    expect(inbox).toMatchObject([
      {
        request_id: asked.request_id,
        clinic_name: 'Vet Patitas Felices',
        patient_name: 'Mango',
        species: 'dog',
        same_name: [{ pet_id: 9000, name: 'Mango' }],
        pets: [{ pet_id: 9000, name: 'Mango' }],
      },
    ]);

    expect(await decide(ANA, asked.request_id, 9000, true)).toMatchObject({
      result: 'accepted',
      pet_id: 9000,
      provider_id: CLINIC,
    });
    const link = await linkOf(500);
    expect(link.pet_id).toBe(9000);
    expect(link.claimed_at).not.toBeNull();
    expect(await raw`select pet_id, pet_created, owner_user_id from clinic_patient_links where patient_id = 500`).toMatchObject([
      { pet_id: 9000, pet_created: false, owner_user_id: ANA },
    ]);
    // The clinic's own client card now points at her account, so the panel can show it.
    expect((await raw`select user_id from clinic_clients where id = 100`)[0].user_id).toBe(ANA);
    // And the request is closed, so the bell does not keep it.
    expect(await pending(ANA)).toEqual([]);
  });

  it('copies no medical record: accepting only sets the link', async () => {
    await raw`insert into clinic_visits (provider_id, patient_id, visit_date, diagnosis) values (${CLINIC}, 500, '2026-03-10', 'Sano')`;
    const asked = await ask(VET, CLINIC, 500);
    await decide(ANA, asked.request_id, 9000, true);
    const [counts] = await raw`select
      (select count(*)::int from pet_vaccinations where pet_id = 9000) as vaccines,
      (select count(*)::int from vet_notes where pet_id = 9000) as notes,
      (select count(*)::int from health_weight_logs where pet_id = 9000) as weights`;
    expect(counts).toEqual({ vaccines: 0, notes: 0, weights: 0 });
  });

  it('asks which Mango when the family has two of that name', async () => {
    await raw`insert into pets (id, owner_user_id, name, species) values (9001, ${ANA}, 'Mango', 'dog'), (9002, ${ANA}, 'Laika', 'dog')`;
    const asked = await ask(VET, CLINIC, 500);
    const [item] = await pending(ANA);
    expect(item.same_name.map((p: any) => p.pet_id)).toEqual([9000, 9001]);
    expect(item.pets.map((p: any) => p.name)).toEqual(['Laika', 'Mango', 'Mango']);
    // She names the second one, and only that one is linked.
    await decide(ANA, asked.request_id, 9001, true);
    expect((await linkOf(500)).pet_id).toBe(9001);
  });

  it('declines without saying why, keeps the clinic records, and is not asked again', async () => {
    const asked = await ask(VET, CLINIC, 500);
    expect(await decide(ANA, asked.request_id, null, false)).toEqual({ result: 'declined' });
    expect((await linkOf(500)).pet_id).toBeNull();
    expect((await raw`select count(*)::int as n from clinic_patients where id = 500`)[0].n).toBe(1);
    expect(await pending(ANA)).toEqual([]);
    expect(await ask(VET, CLINIC, 500)).toEqual({ result: 'declined_before' });
  });

  it('the clinic can take its own question back, and then ask again', async () => {
    const asked = await ask(VET, CLINIC, 500);
    expect(await cancel(VET, asked.request_id)).toEqual({ result: 'cancelled' });
    expect(await pending(ANA)).toEqual([]);
    expect(await ask(VET, CLINIC, 500)).toMatchObject({ result: 'asked' });
  });

  it('two clinics can ask about the same animal, and each link is its own', async () => {
    await client(200, 'Ana Gómez', 'ana@example.com', CLINIC2);
    await patient(600, 200, 'Mango', {}, CLINIC2);
    const a = await ask(VET, CLINIC, 500);
    const b = await ask(VET2, CLINIC2, 600);
    expect((await pending(ANA)).map((r: any) => r.clinic_name).sort()).toEqual(['Huellas', 'Vet Patitas Felices']);
    await decide(ANA, a.request_id, 9000, true);
    await decide(ANA, b.request_id, 9000, true);
    expect((await linkOf(500)).pet_id).toBe(9000);
    expect((await linkOf(600)).pet_id).toBe(9000);
  });
});

describe('what it refuses', () => {
  it('refuses a clinic that is not yours, and a stranger entirely', async () => {
    expect(await ask(VET2, CLINIC, 500)).toEqual({ result: 'forbidden' });
    expect(await ask(BETO, CLINIC, 500)).toEqual({ result: 'forbidden' });
    expect(await ask(null as any, CLINIC, 500)).toEqual({ result: 'forbidden' });
  });

  it('asks nobody twice about the same patient', async () => {
    const first = await ask(VET, CLINIC, 500);
    expect(await ask(VET, CLINIC, 500)).toEqual({ result: 'already_asked', request_id: first.request_id });
    expect(await bell(ANA)).toHaveLength(1);
  });

  it('does not ask about a pet that is already linked, or one that has died', async () => {
    await patient(501, 100, 'Laika', { pet_id: 9000, claimed_at: new Date() });
    expect(await ask(VET, CLINIC, 501)).toEqual({ result: 'already_linked' });
    await patient(502, 100, 'Rocky', { deceased_on: '2025-01-01' });
    expect(await ask(VET, CLINIC, 502)).toEqual({ result: 'deceased' });
  });

  it('has nobody to ask when the card has no e-mail, or no account holds it', async () => {
    await client(101, 'Sin Mail', null);
    await patient(510, 101, 'Nube');
    expect(await ask(VET, CLINIC, 510)).toEqual({ result: 'no_email' });
    await client(102, 'Otro', 'nadie@example.com');
    await patient(511, 102, 'Pelusa');
    expect(await ask(VET, CLINIC, 511)).toEqual({ result: 'no_account' });
  });

  it('does not ask an account that never confirmed its address', async () => {
    await raw`update auth_users set "emailVerified" = null where id = ${ANA}`;
    expect(await ask(VET, CLINIC, 500)).toEqual({ result: 'no_account' });
  });

  it('refuses a patient of another clinic, and one that does not exist', async () => {
    await client(200, 'Ana Gómez', 'ana@example.com', CLINIC2);
    await patient(600, 200, 'Mango', {}, CLINIC2);
    expect(await ask(VET, CLINIC, 600)).toEqual({ result: 'patient_not_found' });
    expect(await ask(VET, CLINIC, 99999)).toEqual({ result: 'patient_not_found' });
  });

  it('only the family it was sent to can answer it', async () => {
    const asked = await ask(VET, CLINIC, 500);
    expect(await pending(BETO)).toEqual([]);
    expect(await decide(BETO, asked.request_id, 9000, true)).toEqual({ result: 'forbidden' });
    expect(await decide(VET, asked.request_id, 9000, true)).toEqual({ result: 'forbidden' });
    expect((await linkOf(500)).pet_id).toBeNull();
  });

  it('refuses a pet that is not theirs', async () => {
    await raw`insert into pets (id, owner_user_id, name, species) values (9100, ${BETO}, 'Mango', 'dog')`;
    const asked = await ask(VET, CLINIC, 500);
    expect(await decide(ANA, asked.request_id, 9100, true)).toEqual({ result: 'not_your_pet' });
    expect((await linkOf(500)).pet_id).toBeNull();
  });

  it('keeps one history per pet per clinic, and a cat history off a dog', async () => {
    await patient(520, 100, 'Mango viejo', { pet_id: 9000, claimed_at: new Date() });
    const asked = await ask(VET, CLINIC, 500);
    expect(await decide(ANA, asked.request_id, 9000, true)).toEqual({ result: 'pet_taken' });

    await raw`insert into pets (id, owner_user_id, name, species) values (9200, ${ANA}, 'Michi', 'cat')`;
    expect(await decide(ANA, asked.request_id, 9200, true)).toEqual({ result: 'species_differs' });
    expect((await linkOf(500)).pet_id).toBeNull();
  });

  it('answers once: a decided request cannot be decided again', async () => {
    const asked = await ask(VET, CLINIC, 500);
    await decide(ANA, asked.request_id, 9000, true);
    expect(await decide(ANA, asked.request_id, 9000, true)).toEqual({ result: 'accepted' });
    expect(await cancel(VET, asked.request_id)).toEqual({ result: 'accepted' });
  });

  it('nobody reads somebody else\'s request', async () => {
    const asked = await ask(VET, CLINIC, 500);
    const seen = (userId: number) =>
      asApp(userId, async (tx) => (await tx`select count(*)::int as n from clinic_link_requests where id = ${asked.request_id}`)[0].n);
    expect(await seen(ANA)).toBe(1); // the family it was sent to
    expect(await seen(VET)).toBe(1); // the clinic that asked
    expect(await seen(VET2)).toBe(0); // the other clinic
    expect(await seen(BETO)).toBe(0); // a stranger
  });

  it('writes to the table go through the functions only', async () => {
    await expect(
      asApp(VET, (tx) => tx`insert into clinic_link_requests (provider_id, patient_id, owner_user_id) values (${CLINIC}, 500, ${ANA})`),
    ).rejects.toThrow();
    const asked = await ask(VET, CLINIC, 500);
    await asApp(ANA, (tx) => tx`update clinic_link_requests set status = 'accepted', pet_id = 9000 where id = ${asked.request_id}`);
    expect((await raw`select status from clinic_link_requests where id = ${asked.request_id}`)[0].status).toBe('pending');
  });
});

describe('the same thing through the screens', () => {
  it('the panel asks, the family answers, and the record shows the account it belongs to', async () => {
    as(VET);
    const asked = await call('POST', `/providers/${CLINIC}/clinic/patients/500/link-request`);
    expect(asked.status).toBe(201);
    expect(asked.data.request).toMatchObject({ status: 'pending' });

    // The clinic's own record says it has asked, so the panel does not ask twice.
    const patient = await call('GET', `/providers/${CLINIC}/clinic/patients/500`);
    expect(patient.data.link).toMatchObject({ pet: null, request: { status: 'pending' } });

    as(ANA);
    const inbox = await call('GET', '/clinic-link-requests');
    expect(inbox.data.requests).toMatchObject([
      { clinic_name: 'Vet Patitas Felices', patient_name: 'Mango', pets: [{ pet_id: 9000, name: 'Mango' }] },
    ]);
    const answered = await call('POST', '/clinic-link-requests', {
      request_id: inbox.data.requests[0].request_id,
      pet_id: 9000,
      accept: true,
    });
    expect(answered.status).toBe(200);
    expect(answered.data).toMatchObject({ accepted: true, pet_id: 9000 });

    as(VET);
    const after = await call('GET', `/providers/${CLINIC}/clinic/patients/500`);
    expect(after.data.link.pet).toMatchObject({ pet_id: 9000, name: 'Mango' });
    expect(after.data.patient.pet_id).toBe(9000);
  });

  it('a clinic cannot ask for somebody else\'s patient, or answer for the family', async () => {
    as(VET2);
    expect((await call('POST', `/providers/${CLINIC}/clinic/patients/500/link-request`)).status).toBe(403);
    as(VET);
    const asked = await call('POST', `/providers/${CLINIC}/clinic/patients/500/link-request`);
    expect((await call('POST', '/clinic-link-requests', { request_id: asked.data.request.id, pet_id: 9000, accept: true })).status)
      .toBe(404);
    expect((await linkOf(500)).pet_id).toBeNull();
  });

  it('a stranger sees nothing to answer, and signed out is refused', async () => {
    as(VET);
    await call('POST', `/providers/${CLINIC}/clinic/patients/500/link-request`);
    as(BETO);
    expect((await call('GET', '/clinic-link-requests')).data.requests).toEqual([]);
    as(null);
    expect((await call('GET', '/clinic-link-requests')).status).toBe(401);
  });

  it('the clinic takes the question back, and the record stops saying it is open', async () => {
    as(VET);
    await call('POST', `/providers/${CLINIC}/clinic/patients/500/link-request`);
    expect((await call('DELETE', `/providers/${CLINIC}/clinic/patients/500/link-request`)).data).toMatchObject({ cancelled: true });
    const patient = await call('GET', `/providers/${CLINIC}/clinic/patients/500`);
    expect(patient.data.link.request.status).toBe('cancelled');
    as(ANA);
    expect((await call('GET', '/clinic-link-requests')).data.requests).toEqual([]);
  });
});

describe('reminders written on the record before the family joins (0225)', () => {
  it('wait on the record, reach the family when they accept, and stop being written there', async () => {
    as(VET);
    const saved = await call('POST', `/providers/${CLINIC}/clinic/patients/500/care-plans`, {
      title: 'Amoxicilina', dose: '250 mg', everyHours: 12, firstTime: '08:00', durationDays: 7,
    });
    expect(saved.status).toBe(201);
    expect(saved.data.plan).toMatchObject({ status: 'pending', times: ['08:00', '20:00'], sentByName: 'Augusto Pérez' });
    as(VET2);
    expect((await call('GET', `/providers/${CLINIC}/clinic/patients/500/care-plans`)).status).toBe(403);

    as(VET);
    await call('POST', `/providers/${CLINIC}/clinic/patients/500/link-request`);
    as(ANA);
    const inbox = await call('GET', '/clinic-link-requests');
    await call('POST', '/clinic-link-requests', { request_id: inbox.data.requests[0].request_id, pet_id: 9000, accept: true });
    expect((await bell(ANA)).map((n: any) => n.type)).toContain('care_plan_sent');
    const [plan] = await raw`select pet_id, owner_user_id, status, title from vet_care_plans`;
    expect(plan).toMatchObject({ pet_id: 9000, owner_user_id: ANA, status: 'waiting', title: 'Amoxicilina' });

    as(VET);
    const after = await call('GET', `/providers/${CLINIC}/clinic/patients/500/care-plans`);
    expect(after.data).toMatchObject({ canSend: false, plans: [{ status: 'waiting' }] });
    const late = await call('POST', `/providers/${CLINIC}/clinic/patients/500/care-plans`, { title: 'Otra', everyHours: 24 });
    expect(late.status).toBe(409);
  });

  it('can be changed or taken back while it waits', async () => {
    as(VET);
    const { data } = await call('POST', `/providers/${CLINIC}/clinic/patients/500/care-plans`, { title: 'Pipeta', everyHours: 24 });
    const path = `/providers/${CLINIC}/clinic/patients/500/care-plans/${data.plan.id}`;
    const changed = await call('PATCH', path, { action: 'update', title: 'Pipeta mensual', everyHours: 24, durationDays: 1 });
    expect(changed.data.plan).toMatchObject({ title: 'Pipeta mensual', durationDays: 1 });
    expect((await call('PATCH', path, { action: 'withdraw' })).data.plan.status).toBe('withdrawn');
    expect((await call('PATCH', path, { action: 'withdraw' })).status).toBe(409);
  });
});
