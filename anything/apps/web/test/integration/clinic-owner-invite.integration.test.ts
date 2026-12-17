// The vet-to-owner invitation (migration 0215), END TO END against real Postgres as pawpi_app: real handlers, real
// functions, real RLS. Only the session and the email vendor are replaced. One test per way two families, two pets or
// two clinics could get mixed up.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, inject } from 'vitest';
import type { Sql } from 'postgres';
import { makeTestSql, resetDb, seedProvider, seedStaff, seedUser } from './db';

const authState = vi.hoisted(() => ({ session: null as any }));
vi.mock('@/auth', () => ({ auth: async () => authState.session }));

const mail = vi.hoisted(() => ({ out: [] as any[], fail: false }));
vi.mock('@/app/api/utils/email', async (importOriginal) => ({
  ...((await importOriginal()) as any),
  sendEmail: async (message: any) => {
    if (mail.fail) return { sent: false, reason: 'send_failed' };
    mail.out.push(message);
    return { sent: true, id: 'test' };
  },
}));

const VET = 10;
const VET2 = 11;
const ANA = 20; // the client; her account email is the one the clinic has
const BETO = 21; // somebody else
const CLINIC = 1;
const CLINIC2 = 2;

let raw: Sql;
let api: any;
let appSql: any;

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
  return { status: res.status, data, text };
};

/** Send the invitation as the clinic and read the link secret and the code out of the email, as the client would. */
async function invite(clientId: number, { provider = CLINIC, vet = VET } = {}) {
  as(vet);
  const res = await call('POST', `/providers/${provider}/clinic/clients/${clientId}/invite`);
  const message = mail.out.at(-1);
  const token = /invitacion\?lang=es#([A-Za-z0-9_-]{43})/.exec(message?.text ?? '')?.[1];
  const code = /\b([2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4})\b/.exec(message?.text ?? '')?.[1];
  return { ...res, message, token, code };
}
const accept = async (user: number, body: unknown) => {
  as(user);
  return await call('POST', '/clinic-invites/accept', body);
};
const verified = (id: number) => raw`update auth_users set "emailVerified" = now() where id = ${id}`;

async function client(id: number, name: string, email: string | null, provider = CLINIC) {
  await raw`insert into clinic_clients (id, provider_id, name, email, phone) values (${id}, ${provider}, ${name}, ${email}, '1144445555')`;
}
async function patient(id: number, clientId: number, name: string, extra: Record<string, unknown> = {}, provider = CLINIC) {
  await raw`insert into clinic_patients ${raw({ id, provider_id: provider, client_id: clientId, name, species_key: 'dog', ...extra })}`;
}
const visit = (patientId: number, day: string, extra: Record<string, unknown>, provider = CLINIC) =>
  raw`insert into clinic_visits ${raw({ provider_id: provider, patient_id: patientId, visit_date: day, ...extra })} returning id`;
const treat = (patientId: number, kind: string, name: string, day: string | null, extra: Record<string, unknown> = {}, provider = CLINIC) =>
  raw`insert into clinic_treatments ${raw({ provider_id: provider, patient_id: patientId, kind, name, given_on: day, ...extra })} returning id`;
const linkOf = async (patientId: number) =>
  (await raw`select pet_id, claimed_at from clinic_patients where id = ${patientId}`)[0];
const recordsOf = async (petId: number) => {
  const [row] = await raw`select
    (select count(*)::int from pet_vaccinations where pet_id = ${petId} and deleted_at is null) as vaccines,
    (select count(*)::int from pet_medications where pet_id = ${petId}) as medicines,
    (select count(*)::int from pet_preventive_treatments where pet_id = ${petId}) as preventives,
    (select count(*)::int from vet_notes where pet_id = ${petId}) as notes,
    (select count(*)::int from health_weight_logs where pet_id = ${petId}) as weights`;
  return row;
};

beforeAll(async () => {
  raw = makeTestSql();
  const url = new URL(inject('TEST_DATABASE_URL'));
  url.username = 'pawpi_app';
  url.password = 'pawpi_app';
  process.env.DATABASE_URL = url.toString();
  process.env.DATABASE_SSL = 'disable';
  process.env.AUTH_SECRET = process.env.AUTH_SECRET || 'test-secret-for-signing';
  ({ api } = (await import('../../__create/route-builder')) as any);
  appSql = ((await import('@/app/api/utils/sql')) as any).default;
});
afterAll(async () => {
  await appSql?.end?.();
  await resetDb(raw);
  await raw.end();
});

beforeEach(async () => {
  await resetDb(raw);
  mail.out.length = 0;
  mail.fail = false;
  await seedUser(raw, { authUserId: VET, profileId: VET, username: 'vet', fullName: 'Augusto Pérez' });
  await seedUser(raw, { authUserId: VET2, profileId: VET2, username: 'vet2', fullName: 'Carla Ruiz' });
  await seedUser(raw, { authUserId: ANA, profileId: ANA, username: 'ana' });
  await seedUser(raw, { authUserId: BETO, profileId: BETO, username: 'beto' });
  await verified(ANA);
  await verified(BETO);
  for (const [provider, vet, slug] of [[CLINIC, VET, 'patitas'], [CLINIC2, VET2, 'huellas']] as const) {
    await seedProvider(raw, { providerId: provider, ownerUserProfileId: vet, slug, status: 'published' });
    await seedStaff(raw, { providerId: provider, userProfileId: vet, role: 'owner' });
  }
  await raw`update providers set name = 'Vet Patitas Felices' where id = ${CLINIC}`;
  await raw`update providers set name = 'Huellas' where id = ${CLINIC2}`;
  await client(100, 'Ana Gómez', 'Ana@Example.com');
  await patient(500, 100, 'Mango', { breed: 'Beagle', sex: 'male', birth_date: '2020-05-01', internal_notes: 'SECRET debe plata' });
  await visit(500, '2026-03-10', { reason: 'Control', diagnosis: 'Sano', vet_name: 'Dra. Ruiz', weight_kg: 12.4 });
  await treat(500, 'vaccine', 'Antirrábica', '2026-03-10', { next_due_on: '2027-03-10', lot: 'A1' });
  await treat(500, 'deworming', 'Total Full', '2026-03-10');
  await treat(500, 'medication', 'Amoxicilina', '2026-03-10');
});

describe('by WhatsApp (0219)', () => {
  const byWhatsapp = async (clientId = 100) => {
    as(VET);
    const res = await call('POST', `/providers/${CLINIC}/clinic/clients/${clientId}/invite`, { channel: 'whatsapp' });
    const text = decodeURIComponent(res.data?.whatsapp ?? '');
    return { ...res, text, token: /#([A-Za-z0-9_-]{43})/.exec(text)?.[1], code: /\b([2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4})\b/.exec(text)?.[1] };
  };

  it('writes the chat with the link and the code, and a client with no email gets in with the end of the phone', async () => {
    await raw`update clinic_clients set email = null where id = 100`;
    const { status, text, token, code } = await byWhatsapp();
    expect(status).toBe(201);
    expect(text).toMatch(/^https:\/\/wa\.me\/5491144445555\?text=Hola Ana, te escribimos de Vet Patitas Felices\./);
    expect(text).toContain('la historia de Mango');
    expect(text).not.toContain('SECRET');
    expect(mail.out).toHaveLength(0);

    as(BETO);
    expect((await call('POST', '/clinic-invites/preview', { token })).data.invite).toMatchObject({ channel: 'whatsapp', needs_email_code: false, needs_phone_digits: true });
    expect((await call('POST', '/clinic-invites/confirm', { token })).data.code).toBe('clinic_invite_confirm_phone');
    expect((await accept(BETO, { code })).data.code).toBe('clinic_invite_confirm_phone');
    expect((await accept(BETO, { code, confirm: '1234' })).data.code).toBe('clinic_invite_phone_wrong');
    const done = await accept(BETO, { code, confirm: '5555' });
    expect(done.status).toBe(200);
    expect((await recordsOf(done.data.pets[0].pet_id)).vaccines).toBe(1);
  });

  it('replaces the email invitation, and refuses a phone with no area code', async () => {
    const first = await invite(100);
    expect((await byWhatsapp()).status).toBe(201);
    expect((await accept(ANA, { token: first.token })).data.code).toBe('clinic_invite_revoked');
    await raw`update clinic_clients set phone = '4444-5555' where id = 100`;
    expect(await byWhatsapp()).toMatchObject({ status: 400, data: { code: 'clinic_invite_no_phone' } });
    as(VET2);
    expect((await call('POST', `/providers/${CLINIC}/clinic/clients/100/invite`, { channel: 'whatsapp' })).status).toBe(403);
  });

  it('knows what there is to remind each client of', async () => {
    const list = async () => {
      as(VET);
      return (await call('GET', `/providers/${CLINIC}/clinic/invites`)).data;
    };
    const day = async (n: number) => (await raw`select ((now() at time zone 'America/Argentina/Buenos_Aires')::date + ${n}::int)::text as d`)[0].d;
    expect((await list()).clinic_name).toBe('Vet Patitas Felices');
    expect((await list()).clients[0].next_visit).toBeNull();
    const [late, soon, past] = [await day(9), await day(3), await day(-3)];
    for (const [on, status] of [[late, 'scheduled'], [soon, null], [past, 'scheduled'], [await day(1), 'cancelled']] as const)
      await raw`insert into clinic_appointments (provider_id, client_id, patient_id, appointment_date, status) values (${CLINIC}, 100, 500, ${on}, ${status})`;
    await treat(500, 'vaccine', 'Séxtuple', '2025-01-01', { next_due_on: past });
    const [client] = (await list()).clients;
    expect(client.next_visit).toEqual({ pet: 'Mango', date: soon, time: null });
    expect(client.next_due).toEqual({ pet: 'Mango', name: 'Séxtuple', date: past });
    await treat(500, 'vaccine', 'séxtuple', past); // given since: nothing to remind
    expect((await list()).clients[0].next_due?.name).not.toBe('Séxtuple');
  });
});

describe('the invitation works', () => {
  it('emails the client, and accepting gives them the pet with its whole history', async () => {
    const sent = await invite(100);
    expect(sent.status).toBe(201);
    expect(sent.message.to).toBe('ana@example.com');
    expect(sent.message.subject).toBe('Augusto de Vet Patitas Felices te invita a PawPi');
    expect(sent.message.text).toContain('Mango');
    expect(sent.message.headers['List-Unsubscribe']).toBeTruthy();
    // The clinic never sees the link or the code.
    expect(sent.text).not.toContain(sent.token);
    expect(sent.text).not.toContain(sent.code);

    const res = await accept(ANA, { token: sent.token });
    expect(res.status).toBe(200);
    expect(res.data.pets).toMatchObject([{ name: 'Mango', created: true, added: 5, merged: 0 }]);
    const petId = res.data.pets[0].pet_id;

    const [pet] = await raw`select * from pets where id = ${petId}`;
    expect(pet).toMatchObject({ owner_user_id: ANA, name: 'Mango', species: 'dog', breed: 'Beagle', gender: 'male' });
    expect(pet.handle).toMatch(/^mango/);
    expect(await recordsOf(petId)).toEqual({ vaccines: 1, medicines: 1, preventives: 1, notes: 1, weights: 1 });
    const [vaccine] = await raw`select name, lot, clinic_name, expires_on::text from pet_vaccinations where pet_id = ${petId}`;
    expect(vaccine).toEqual({ name: 'Antirrábica', lot: 'A1', clinic_name: 'Vet Patitas Felices', expires_on: '2027-03-10' });
    const [note] = await raw`select note, vet_name, note_date::text from vet_notes where pet_id = ${petId}`;
    expect(note).toEqual({ note: 'Motivo: Control\nDiagnóstico: Sano', vet_name: 'Dra. Ruiz · Vet Patitas Felices', note_date: '2026-03-10' });

    expect((await linkOf(500)).pet_id).toBe(petId);
    expect((await raw`select user_id from clinic_clients where id = 100`)[0].user_id).toBe(ANA);
    // Nothing is shared with the clinic by accepting.
    expect(await raw`select 1 from care_access_grants`).toHaveLength(0);
  });

  it('works with the typed code, however it is typed, and only once', async () => {
    const { code } = await invite(100);
    expect((await accept(ANA, { code: ` ${code!.toLowerCase()} ` })).status).toBe(200);
    const again = await accept(ANA, { code });
    expect([again.status, again.data.code]).toEqual([409, 'clinic_invite_already_yours']);
    expect((await raw`select count(*)::int as n from pets where owner_user_id = ${ANA}`)[0].n).toBe(1);
  });

  it('works for an account that has no profile yet', async () => {
    await raw`insert into auth_users (id, name, email, "emailVerified") values (30, 'Nueva', 'nueva@example.com', now())`;
    await client(130, 'Nueva', 'nueva@example.com');
    await patient(530, 130, 'Luna', { species_key: 'cat' });
    const { token } = await invite(130);
    as(30);
    // The very first thing such an account asks already says whether its mailbox needs confirming.
    expect((await call('POST', '/clinic-invites/preview', { token })).data.invite.needs_email_code).toBe(false);
    await raw`insert into auth_users (id, name, email, "emailVerified") values (31, 'Otra', 'otra@example.com', now())`;
    as(31);
    expect((await call('POST', '/clinic-invites/preview', { token })).data.invite.needs_email_code).toBe(true);
    as(30);
    const res = await call('POST', '/clinic-invites/accept', { token });
    expect(res.status).toBe(200);
    expect((await linkOf(530)).pet_id).toBe(res.data.pets[0].pet_id);
  });

  it('never hands over the internal notes', async () => {
    const { token } = await invite(100);
    const res = await accept(ANA, { token });
    const everything = await raw`
      select to_jsonb(p)::text as t from pets p union all select to_jsonb(n)::text from vet_notes n
      union all select to_jsonb(v)::text from pet_vaccinations v union all select to_jsonb(m)::text from pet_preventive_treatments m`;
    expect(res.text + everything.map((r) => r.t).join()).not.toContain('SECRET');
  });
});

describe('the wrong person', () => {
  it('sees only the clinic and the pet name before accepting', async () => {
    const { token } = await invite(100);
    as(null);
    const { status, data, text } = await call('POST', '/clinic-invites/preview', { token });
    expect(status).toBe(200);
    expect(data.invite).toMatchObject({ clinic_name: 'Vet Patitas Felices', email_hint: 'a***@example.com', pets: [{ name: 'Mango' }] });
    for (const hidden of ['Gómez', '1144445555', 'ana@example.com', 'Sano', 'Antirr', 'SECRET']) expect(text).not.toContain(hidden);
  });

  it('with a forwarded email cannot accept without the 6 digits sent to the mailbox on file', async () => {
    const { token } = await invite(100);
    expect((await accept(BETO, { token })).data.code).toBe('clinic_invite_confirm_email');
    mail.out.length = 0;
    const asked = await call('POST', '/clinic-invites/confirm', { token });
    expect(asked.status).toBe(200);
    expect(mail.out[0].to).toBe('ana@example.com');
    expect(asked.text).not.toContain('ana@example.com');
    const digits = /\b(\d{6})\b/.exec(mail.out[0].text)![1];
    expect(asked.text).not.toContain(digits);
    const wrong = digits === '000000' ? '000001' : '000000';
    expect((await accept(BETO, { token, confirm: wrong })).data.code).toBe('clinic_invite_confirm_wrong');
    expect((await linkOf(500)).pet_id).toBeNull();
    // Digits asked for by one account do not work on another.
    await raw`update auth_users set email = 'other@example.com' where id = ${ANA}`;
    expect((await accept(ANA, { token, confirm: digits })).data.code).toBe('clinic_invite_confirm_expired');
    // Joined with another email, but does hold that mailbox: fine.
    expect((await accept(BETO, { token, confirm: digits })).status).toBe(200);
  });

  it('cannot guess the 6 digits: five tries, then they are dead', async () => {
    const { token } = await invite(100);
    as(BETO);
    await call('POST', '/clinic-invites/confirm', { token });
    const digits = /\b(\d{6})\b/.exec(mail.out.at(-1).text)![1];
    for (let n = 0; n < 5; n += 1) await accept(BETO, { token, confirm: digits === '111111' ? '222222' : '111111' });
    expect((await accept(BETO, { token, confirm: digits })).data.code).toBe('clinic_invite_confirm_expired');
  });

  it('who typed that address at sign-up but never confirmed it does not pass as its owner', async () => {
    await raw`update auth_users set "emailVerified" = null where id = ${ANA}`;
    const { token } = await invite(100);
    expect((await accept(ANA, { token })).data.code).toBe('clinic_invite_confirm_email');
    await raw`insert into auth_accounts ("userId", type, provider, "providerAccountId") values (${ANA}, 'oidc', 'google', 'g1')`;
    expect((await accept(ANA, { token })).status).toBe(200);
  });

  it('can say "this is not my pet", signed out, and the link stops working', async () => {
    const { token } = await invite(100);
    as(null);
    expect((await call('POST', '/clinic-invites/decline', { token })).status).toBe(200);
    expect((await accept(ANA, { token })).data.code).toBe('clinic_invite_revoked');
    expect((await raw`select declined_at from clinic_owner_invites`)[0].declined_at).not.toBeNull();
  });

  it('gets nothing from an unknown, malformed or missing secret', async () => {
    for (const body of [{ token: 'x'.repeat(43) }, { token: 5 }, { code: 'ABCD-EFGH-JKMN' }, {}, null]) {
      expect((await accept(BETO, body)).data.code).toBe('clinic_invite_invalid');
    }
  });
});

describe('two people, one invitation', () => {
  it('lets exactly one of them in when they accept at the same time', async () => {
    const { token } = await invite(100);
    // Both hold the address: one by confirmed email, the other by the same email in another case.
    await raw`update auth_users set email = 'ANA@example.com' where id = ${BETO}`;
    const tx = (uid: number) => {
      const url = process.env.DATABASE_URL!;
      return import('postgres').then(async ({ default: pg }) => {
        const c = pg(url, { max: 1, onnotice: () => {} });
        const { hashInviteToken } = (await import('@/app/api/utils/vetInvite')) as any;
        try {
          return await c.begin(async (t) => {
            await t`select set_config('app.current_user_id', ${String(uid)}, true)`;
            const [{ r }] = await t`select app_clinic_invite_accept(${hashInviteToken(token)}, '{}'::jsonb, null) as r`;
            await t`select pg_sleep(0.2)`;
            return r.result as string;
          });
        } finally {
          await c.end();
        }
      });
    };
    expect((await Promise.all([tx(ANA), tx(BETO)])).sort()).toEqual(['ok', 'used']);
    expect((await raw`select count(*)::int as n from pets`)[0].n).toBe(1);
    expect((await raw`select count(*)::int as n from clinic_patient_links`)[0].n).toBe(1);
  });
});

describe('the pet is already in PawPi', () => {
  const myMango = async (species = 'dog') => {
    await raw`insert into pets (id, owner_user_id, name, species) values (900, ${ANA}, ' mango', ${species})`;
  };

  it('asks instead of joining, then joins the one the owner points at without repeating what they had', async () => {
    await myMango();
    // The owner had typed the same vaccine under another of its names, without the lot, and the same weight in pounds.
    await raw`insert into pet_vaccinations (pet_id, owner_user_id, name, date_given) values (900, ${ANA}, 'Rabia', '2026-03-10')`;
    await raw`insert into health_weight_logs (pet_id, owner_user_id, logged_at, weight, weight_unit) values (900, ${ANA}, '2026-03-10T20:00:00Z', 27.34, 'lbs')`;
    const { token } = await invite(100);
    const ask = await accept(ANA, { token });
    expect([ask.status, ask.data.code, ask.data.patients]).toEqual([409, 'clinic_invite_choose_pet', [500]]);
    expect((await linkOf(500)).pet_id).toBeNull();

    const res = await accept(ANA, { token, choices: { 500: 900 } });
    expect(res.data.pets).toMatchObject([{ pet_id: 900, created: false, added: 3, merged: 2 }]);
    expect(await recordsOf(900)).toEqual({ vaccines: 1, medicines: 1, preventives: 1, notes: 1, weights: 1 });
    expect((await raw`select name, lot, expires_on::text from pet_vaccinations`)[0]).toEqual({ name: 'Rabia', lot: 'A1', expires_on: '2027-03-10' });
    expect((await raw`select count(*)::int as n from pets where owner_user_id = ${ANA}`)[0].n).toBe(1);
  });

  it('makes a second pet when the owner says it is another Mango', async () => {
    await myMango();
    const { token } = await invite(100);
    const res = await accept(ANA, { token, choices: { 500: 'new' } });
    expect(res.data.pets[0].created).toBe(true);
    expect(await recordsOf(900)).toMatchObject({ vaccines: 0, notes: 0 });
  });

  it("refuses somebody else's pet, another species, and one pet for two patients", async () => {
    await myMango('cat');
    await raw`insert into pets (id, owner_user_id, name, species) values (901, ${BETO}, 'Mango', 'dog'), (902, ${ANA}, 'Rocky', 'dog')`;
    await patient(501, 100, 'Rocky');
    const { token } = await invite(100);
    expect((await accept(ANA, { token, choices: { 500: 901, 501: 'skip' } })).data.code).toBe('clinic_invite_bad_choice');
    expect((await accept(ANA, { token, choices: { 500: 900, 501: 'skip' } })).data.code).toBe('clinic_invite_species_differs');
    expect((await accept(ANA, { token, choices: { 500: 902, 501: 902 } })).data.code).toBe('clinic_invite_bad_choice');
    expect((await linkOf(500)).pet_id).toBeNull();
    expect((await linkOf(501)).pet_id).toBeNull();
  });
});

describe('two clinics, one pet', () => {
  it('keeps a file per clinic, shows the owner the same thing once, and says who wrote the rest', async () => {
    const first = await invite(100);
    const petId = (await accept(ANA, { token: first.token })).data.pets[0].pet_id;

    await client(200, 'Ana G.', 'ana@example.com', CLINIC2);
    await patient(600, 200, 'Mango', {}, CLINIC2);
    await treat(600, 'vaccine', 'Rabia', '2026-03-10', {}, CLINIC2); // the same dose
    await treat(600, 'vaccine', 'Rabia', '2025-03-01', {}, CLINIC2); // another year
    await visit(600, '2026-03-10', { reason: 'control', diagnosis: 'SANO' }, CLINIC2); // the same words
    await visit(600, '2026-06-01', { reason: 'Otitis' }, CLINIC2);
    const second = await invite(200, { provider: CLINIC2, vet: VET2 });
    const res = await accept(ANA, { token: second.token, choices: { 600: petId } });
    expect(res.data.pets).toMatchObject([{ added: 2, merged: 2 }]);
    expect(await recordsOf(petId)).toMatchObject({ vaccines: 2, notes: 2 });
    expect((await raw`select clinic_name from pet_vaccinations order by date_given`).map((r) => r.clinic_name)).toEqual(['Huellas', 'Vet Patitas Felices']);

    // Neither clinic can read the other's file, invitations or links.
    as(VET2);
    for (const path of [`/providers/${CLINIC}/clinic/clients`, `/providers/${CLINIC}/clinic/patients/500`]) {
      expect((await call('GET', path)).status).toBe(403);
    }
    expect((await call('POST', `/providers/${CLINIC}/clinic/clients/100/invite`)).status).toBe(403);
    expect((await call('POST', `/providers/${CLINIC2}/clinic/clients/100/invite`)).status).toBe(404);
    await appSql.begin(async (t: any) => {
      await t`select set_config('app.current_user_id', ${String(VET2)}, true)`;
      expect(await t`select 1 from clinic_owner_invites where provider_id = ${CLINIC}`).toHaveLength(0);
      expect(await t`select 1 from clinic_patient_links where provider_id = ${CLINIC}`).toHaveLength(0);
      expect((await t`select app_clinic_linked_history(500) as h`)[0].h).toBeNull();
    });
  });

  it('keeps two different doses of one vaccine on one day apart when their lots differ', async () => {
    await treat(500, 'vaccine', 'Antirrábica', '2026-03-10', { lot: 'B2' });
    const { token } = await invite(100);
    const petId = (await accept(ANA, { token })).data.pets[0].pet_id;
    expect((await recordsOf(petId)).vaccines).toBe(2);
  });
});

describe('later', () => {
  it('brings only what the clinic added since, and not what the owner deleted', async () => {
    const { token } = await invite(100);
    const petId = (await accept(ANA, { token })).data.pets[0].pet_id;
    expect((await call('POST', '/clinic-invites/sync', { petId })).data.clinics).toMatchObject([{ added: 0, merged: 0 }]);
    await raw`update pet_vaccinations set deleted_at = now() where pet_id = ${petId}`;
    await treat(500, 'vaccine', 'Quíntuple', '2026-07-01');
    expect((await call('POST', '/clinic-invites/sync', { petId })).data.clinics).toMatchObject([{ added: 1 }]);
    expect((await raw`select name from pet_vaccinations where deleted_at is null`).map((r) => r.name)).toEqual(['Quíntuple']);
    // Somebody else asking about that pet gets nothing.
    as(BETO);
    expect((await call('POST', '/clinic-invites/sync', { petId })).data.clinics).toEqual([]);
  });

  it('a wrong link can be undone: the clinic keeps its file and the owner keeps only their own records', async () => {
    await raw`insert into pets (id, owner_user_id, name, species) values (900, ${ANA}, 'Mango', 'dog')`;
    await raw`insert into pet_vaccinations (pet_id, owner_user_id, name, date_given) values (900, ${ANA}, 'Rabia', '2026-03-10'), (900, ${ANA}, 'Moquillo', '2024-01-01')`;
    const { token } = await invite(100);
    await accept(ANA, { token, choices: { 500: 900 } });

    as(BETO);
    expect((await call('DELETE', '/clinic-invites/sync', { patientId: 500, removeCopies: true })).status).toBe(404);
    as(ANA);
    expect((await call('DELETE', '/clinic-invites/sync', { patientId: 500, removeCopies: true })).status).toBe(200);
    expect(await recordsOf(900)).toEqual({ vaccines: 2, medicines: 0, preventives: 0, notes: 0, weights: 0 });
    expect((await raw`select lot, expires_on from pet_vaccinations where name = 'Rabia'`)[0]).toEqual({ lot: null, expires_on: null });
    expect(await linkOf(500)).toEqual({ pet_id: null, claimed_at: null });
    expect((await raw`select count(*)::int as n from clinic_treatments`)[0].n).toBe(3);
    expect((await raw`select unlinked_by, owner_user_id from clinic_patient_links`)[0]).toEqual({ unlinked_by: 'owner', owner_user_id: ANA });
    // And the clinic can invite again.
    expect((await invite(100)).status).toBe(201);
  });

  it('a record two clinics have stays when only one of them is unlinked', async () => {
    const petId = (await accept(ANA, { token: (await invite(100)).token })).data.pets[0].pet_id;
    await client(200, 'Ana', 'ana@example.com', CLINIC2);
    await patient(600, 200, 'Mango', {}, CLINIC2);
    await treat(600, 'vaccine', 'Rabia', '2026-03-10', {}, CLINIC2);
    const second = await invite(200, { provider: CLINIC2, vet: VET2 });
    await accept(ANA, { token: second.token, choices: { 600: petId } });
    await call('DELETE', '/clinic-invites/sync', { patientId: 500, removeCopies: true });
    expect(await recordsOf(petId)).toEqual({ vaccines: 1, medicines: 0, preventives: 0, notes: 0, weights: 0 });
    await call('DELETE', '/clinic-invites/sync', { patientId: 600, removeCopies: true });
    expect((await recordsOf(petId)).vaccines).toBe(0);
  });

  it('deleting the pet or the account does not touch or block the clinic file', async () => {
    const petId = (await accept(ANA, { token: (await invite(100)).token })).data.pets[0].pet_id;
    await raw`delete from pets where id = ${petId}`;
    expect((await linkOf(500)).pet_id).toBeNull();
    await raw`delete from user_profiles where id = ${ANA}`;
    expect((await raw`select user_id from clinic_clients where id = 100`)[0].user_id).toBeNull();
    expect((await raw`select count(*)::int as n from clinic_visits`)[0].n).toBe(1);
  });
});

describe('what the clinic can and cannot do', () => {
  it("cannot link a patient to anybody's pet by writing to its own tables", async () => {
    await raw`insert into pets (id, owner_user_id, name, species) values (901, ${BETO}, 'Mango', 'dog')`;
    const asVet = (fn: (t: any) => Promise<unknown>) =>
      appSql.begin(async (t: any) => {
        await t`select set_config('app.current_user_id', ${String(VET)}, true)`;
        await fn(t);
      });
    await expect(asVet((t) => t`update clinic_patients set pet_id = 901, claimed_at = now() where id = 500`)).rejects.toThrow(/accepting an invitation/);
    await expect(asVet((t) => t`insert into clinic_patients (provider_id, name, pet_id, claimed_at) values (${CLINIC}, 'X', 901, now())`)).rejects.toThrow(/accepting an invitation/);
    await expect(asVet((t) => t`update clinic_clients set user_id = ${BETO} where id = 100`)).rejects.toThrow(/accepting an invitation/);
    await expect(asVet((t) => t`insert into clinic_owner_invites (provider_id, client_id, email, code_hash, token_hash, expires_at) values (${CLINIC}, 100, 'x@x.co', ${'a'.repeat(64)}, ${'b'.repeat(64)}, now() + interval '1 day')`)).rejects.toThrow();
    // An ordinary edit still works, also once the patient is linked; moving the link does not, for anybody.
    await accept(ANA, { token: (await invite(100)).token });
    await asVet((t) => t`update clinic_patients set colour = 'marrón' where id = 500`);
    await expect(raw`update clinic_patients set pet_id = 901 where id = 500`).rejects.toThrow(/moved to another pet/);
  });

  it('sending again kills the earlier link and code; cancelling kills the live one', async () => {
    const one = await invite(100);
    const two = await invite(100);
    expect((await accept(ANA, { token: one.token })).data.code).toBe('clinic_invite_revoked');
    as(VET);
    expect((await call('DELETE', `/providers/${CLINIC}/clinic/clients/100/invite`)).data).toEqual({ cancelled: true });
    expect((await accept(ANA, { code: two.code })).data.code).toBe('clinic_invite_revoked');
  });

  it('a late invitation does not work', async () => {
    const { token } = await invite(100);
    await raw`update clinic_owner_invites set created_at = now() - interval '31 days', expires_at = now() - interval '1 day'`;
    expect((await accept(ANA, { token })).data.code).toBe('clinic_invite_expired');
  });

  it('says why it cannot invite: no email, no pets left, three in a week, opted out', async () => {
    await client(101, 'Sin email', null);
    await patient(510, 101, 'Toto');
    await client(102, 'Solo fallecidos', 'x@example.com');
    await patient(511, 102, 'Firulais', { deceased_on: '2024-01-01' });
    expect((await invite(101)).data.code).toBe('clinic_invite_no_email');
    expect((await invite(102)).data.code).toBe('clinic_invite_no_pets');

    const { message } = await invite(100);
    await invite(100);
    await invite(100);
    expect((await invite(100)).data.code).toBe('clinic_invite_too_many');

    const url = new URL(/https?:\/\/\S+opt-out\?t=\S+?(?=[)\s]|$)/.exec(message.text)![0]);
    const path = `/clinic-invites/opt-out${url.search}`;
    as(null);
    expect((await call('GET', path)).status).toBe(200);
    expect(await raw`select 1 from clinic_invite_opt_outs`).toHaveLength(0); // a scanner opening it changes nothing
    expect((await call('POST', `${path.slice(0, -2)}xx`)).status).toBe(400);
    expect((await call('POST', path)).status).toBe(200);
    await raw`delete from clinic_owner_invites`;
    // From any clinic, and for the same address under another client.
    await client(200, 'Ana', 'ANA@example.com', CLINIC2);
    await patient(600, 200, 'Mango', {}, CLINIC2);
    expect((await invite(200, { provider: CLINIC2, vet: VET2 })).data.code).toBe('clinic_invite_opted_out');
  });

  it('an email that could not be sent leaves no live invitation behind', async () => {
    mail.fail = true;
    expect((await invite(100)).status).toBe(502);
    expect((await raw`select revoked_at, sent_at from clinic_owner_invites`)[0]).toMatchObject({ sent_at: null });
    expect(await raw`select 1 from clinic_owner_invites where revoked_at is null`).toHaveLength(0);
  });

  it('a pet added to the client after the invitation was sent is not part of it', async () => {
    const { token } = await invite(100);
    await patient(501, 100, 'Ajeno');
    const res = await accept(ANA, { token });
    expect(res.data.pets.map((p: any) => p.name)).toEqual(['Mango']);
    expect((await linkOf(501)).pet_id).toBeNull();
  });
});

describe('the panel', () => {
  it('lists clients, their pets and where each invitation stands, without any link or code', async () => {
    await client(101, 'Berta', null);
    const states = async () => {
      as(VET);
      const res = await call('GET', `/providers/${CLINIC}/clinic/invites`);
      return Object.fromEntries(res.data.clients.map((c: any) => [c.name, c.state]));
    };
    expect(await states()).toEqual({ 'Ana Gómez': 'none', Berta: 'none' });
    const { token } = await invite(100);
    expect((await states())['Ana Gómez']).toBe('sent');
    as(null);
    await call('POST', '/clinic-invites/decline', { token });
    expect((await states())['Ana Gómez']).toBe('declined');
    const again = await invite(100);
    await accept(ANA, { token: again.token });
    expect((await states())['Ana Gómez']).toBe('joined');
    as(VET);
    const found = await call('GET', `/providers/${CLINIC}/clinic/invites?q=mang`);
    expect(found.data.clients).toMatchObject([{ id: 100, pets: [{ name: 'Mango', linked: true }] }]);
    expect(found.text).not.toMatch(/hash|token/);
    as(VET2);
    expect((await call('GET', `/providers/${CLINIC}/clinic/invites`)).status).toBe(403);
  });

  it('a client the import joined by name alone needs somebody to look at the pets first', async () => {
    const [{ id }] = await raw`insert into clinic_imports (provider_id, filename, kind, status) values (${CLINIC}, 'a.csv', 'csv', 'committed') returning id`;
    await raw`insert into clinic_import_rows (import_id, provider_id, row_number, issues, clinic_client_id, status)
      values (${id}, ${CLINIC}, 1, '[{"field":"client.name","code":"client_name_only","value":"Ana"}]'::jsonb, 100, 'imported')`;
    expect((await invite(100)).data.code).toBe('clinic_invite_check_pets');
    as(VET);
    expect((await call('GET', `/providers/${CLINIC}/clinic/invites`)).data.clients[0].check_pets).toBe(true);
    expect((await call('POST', `/providers/${CLINIC}/clinic/clients/100/invite`, { petsChecked: true })).status).toBe(201);
  });
});

describe('the family-code field of today\'s app', () => {
  it('takes a clinic code too, and still says when a code exists nowhere', async () => {
    const { code } = await invite(100);
    as(BETO);
    expect((await call('POST', '/pet-invite-codes/redeem', { code })).data.code).toBe('clinic_invite_confirm_email');
    as(ANA);
    expect((await call('POST', '/pet-invite-codes/redeem', { code: 'ABCD-EFGH-JKMN' })).data.code).toBe('invite_invalid');
    const res = await call('POST', '/pet-invite-codes/redeem', { code });
    expect(res.data).toMatchObject({ ok: true, pet_name: 'Mango', role: 'owner' });
    expect((await recordsOf(res.data.pet_id)).vaccines).toBe(1);
  });
});

describe('all or nothing', () => {
  it('a failure while copying leaves the invitation unused and no pet behind', async () => {
    await raw.unsafe(`create or replace function zz_fail() returns trigger language plpgsql as $$ begin raise exception 'boom'; end $$;
      create trigger zz_fail before insert on vet_notes for each row execute function zz_fail();`);
    const { token } = await invite(100);
    try {
      expect((await accept(ANA, { token })).status).toBe(500);
    } finally {
      await raw.unsafe('drop trigger zz_fail on vet_notes; drop function zz_fail();');
    }
    expect((await linkOf(500)).pet_id).toBeNull();
    expect((await raw`select count(*)::int as n from pets`)[0].n).toBe(0);
    expect((await accept(ANA, { token })).status).toBe(200);
  });
});
