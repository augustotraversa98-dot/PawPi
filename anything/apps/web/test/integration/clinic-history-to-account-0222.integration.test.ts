// Migration 0222 on real Postgres, at the level of its functions: a clinic sends its history of a pet to the account of
// somebody it already deals with, only that account can accept, and the owner says which of their pets it is.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import { MIGRATIONS_DIR, makeTestSql, resetDb, seedProvider, seedStaff, seedUser } from './db';

const VET = 10;
const ANA = 20;
const BETO = 21;
const VET2 = 11;
const CLINIC2 = 2;
const CLINIC = 1;
const sha = (value: string) => createHash('sha256').update(value).digest('hex');

let raw: Sql;
let n = 0;

/** One function call as that account, with the app's own role. */
const as = async (user: number | null, query: (tx: any) => any) =>
  await raw.begin(async (tx) => {
    await tx`set local role pawpi_app`;
    await tx`select set_config('app.current_user_id', ${user === null ? '' : String(user)}, true)`;
    return Object.values((await query(tx))[0])[0] as any;
  });

const accept = (user: number, hash: string, choices: object = {}) =>
  as(user, (tx) => tx`select app_clinic_invite_accept(${hash}, ${JSON.stringify(choices)}::text::jsonb, null)`);
const preview = (user: number | null, hash: string) => as(user, (tx) => tx`select app_clinic_invite_preview(${hash})`);
const keyOf = (user: number | null, id: number) => as(user, (tx) => tx`select app_clinic_invite_key(${id})`);
const recipient = (user: number, id: number) => as(user, (tx) => tx`select app_clinic_invite_recipient(${id})`);
async function sendTo(account: number, { vet = VET, clinic = CLINIC, client = 100 } = {}) {
  n += 1;
  const [token, code] = [sha(`token ${n}`), sha(`code ${n}`)];
  const made = await as(vet, (tx) => tx`select app_clinic_invite_to_account(${clinic}, ${client}, ${account}, ${code}, ${token}, 30)`);
  return { made, token, code };
}
const known = (user: number, clinic = CLINIC) =>
  as(user, (tx) => tx`select coalesce(jsonb_agg(to_jsonb(a) order by a.user_id), '[]') from app_clinic_known_accounts(${clinic}) a`);
const sure = (clinic = CLINIC, vet = VET, client = 100) =>
  as(vet, (tx) => tx`select coalesce(jsonb_agg(to_jsonb(a)), '[]') from app_clinic_client_accounts(${clinic}, ${[client]}::int[]) a`);
const pet = async (id: number, owner: number, name: string, species = 'dog') =>
  raw`insert into pets (id, owner_user_id, name, species) values (${id}, ${owner}, ${name}, ${species})`;
const booking = (owner: number, petId: number, clinic = CLINIC) =>
  raw`insert into vet_appointments (pet_id, owner_user_id, provider_id, title, appointment_date, appointment_time, clinic)
      values (${petId}, ${owner}, ${clinic}, 'Control', current_date, '10:00', 'Vet')`;

beforeAll(() => {
  raw = makeTestSql();
});
afterAll(async () => {
  await resetDb(raw);
  await raw.end();
});
beforeEach(async () => {
  await resetDb(raw);
  for (const [id, username] of [[VET, 'vet'], [VET2, 'vet2'], [ANA, 'ana'], [BETO, 'beto']] as const)
    await seedUser(raw, { authUserId: id, profileId: id, username });
  await seedProvider(raw, { providerId: CLINIC, ownerUserProfileId: VET, slug: 'patitas', status: 'published' });
  await seedStaff(raw, { providerId: CLINIC, userProfileId: VET, role: 'owner' });
  await raw`insert into clinic_clients (id, provider_id, name, email, phone) values (100, ${CLINIC}, 'Ana', null, '+54 9 11 4444-5555')`;
  await raw`insert into clinic_patients (id, provider_id, client_id, name, species_key) values (500, ${CLINIC}, 100, 'Mango', 'dog')`;
});


describe('who a clinic can send a history to', () => {
  it('only somebody it deals with in PawPi, shown with the pets it knows, and only to its own staff', async () => {
    await pet(900, ANA, 'Mango');
    await pet(901, ANA, 'Secreta');
    expect(await known(VET)).toEqual([]);
    expect((await sendTo(ANA)).made).toEqual({ result: 'account_unknown' });
    await booking(ANA, 900);
    expect(await known(VET)).toMatchObject([{ user_id: ANA, pets: ['Mango'] }]);
    expect(await known(BETO)).toEqual([]);
    expect((await sendTo(ANA, { vet: BETO })).made).toEqual({ result: 'forbidden' });
    expect((await sendTo(ANA)).made).toMatchObject({ result: 'ok' });
    await raw`insert into user_blocks (blocker_user_id, blocked_user_id) values (${ANA}, ${VET})`;
    expect(await known(VET)).toEqual([]);
  });

  it('is sure of an account by its confirmed email, only among people it deals with', async () => {
    await raw`update clinic_clients set email = ' Ana@Example.com ' where id = 100`;
    await raw`update auth_users set "emailVerified" = now() where id = ${ANA}`;
    expect(await sure()).toEqual([]); // an account exists, but this clinic must not learn it
    await pet(900, ANA, 'Mango');
    await booking(ANA, 900);
    expect(await sure()).toMatchObject([{ client_id: 100, user_id: ANA, why: 'email' }]);
    await raw`update auth_users set "emailVerified" = null where id = ${ANA}`;
    expect(await sure()).toEqual([]);
  });
});

describe('the owner answers', () => {
  beforeEach(async () => {
    await pet(900, ANA, 'Manguito');
    await pet(901, ANA, 'Michi', 'cat');
    await booking(ANA, 900);
  });

  it('only the account it was sent to, which picks its pet though it is called differently', async () => {
    const { made, token, code } = await sendTo(ANA);
    expect(await keyOf(ANA, made.invite_id)).toBe(token);
    expect(await keyOf(BETO, made.invite_id)).toBeNull();
    expect(await keyOf(null, made.invite_id)).toBeNull();
    expect(await recipient(VET, made.invite_id)).toBe(ANA);
    expect(await recipient(BETO, made.invite_id)).toBeNull();

    const seen = await preview(ANA, token);
    expect(seen).toMatchObject({ channel: 'app', wrong_account: false, needs_email_code: false, needs_phone_digits: false });
    expect(seen.pets[0].your_pets).toEqual([{ pet_id: 900, name: 'Manguito', same: false }]); // not the cat
    expect((await preview(BETO, token)).wrong_account).toBe(true);
    expect(await accept(BETO, code)).toEqual({ result: 'wrong_account' });
    expect(await accept(ANA, token, { 500: '900' })).toMatchObject({ result: 'ok', linked: [{ pet_id: 900, created: false }] });
    expect((await raw`select count(*)::int as n from pets where owner_user_id = ${ANA}`)[0].n).toBe(2);
  });

  it('a second clinic adds its own history to the same pet', async () => {
    const first = await sendTo(ANA);
    await accept(ANA, first.token, { 500: '900' });
    await seedProvider(raw, { providerId: CLINIC2, ownerUserProfileId: VET2, slug: 'huellas', status: 'published' });
    await seedStaff(raw, { providerId: CLINIC2, userProfileId: VET2, role: 'owner' });
    await raw`insert into clinic_clients (id, provider_id, name) values (200, ${CLINIC2}, 'Ana G')`;
    await raw`insert into clinic_patients (id, provider_id, client_id, name, species_key) values (600, ${CLINIC2}, 200, 'Mango', 'dog')`;
    const there = { vet: VET2, clinic: CLINIC2, client: 200 };
    expect((await sendTo(ANA, there)).made).toEqual({ result: 'account_unknown' });
    await booking(ANA, 900, CLINIC2);
    const second = await sendTo(ANA, there);
    expect((await preview(ANA, second.token)).pets[0].your_pets).toHaveLength(1);
    expect(await accept(ANA, second.token, { 600: '900' })).toMatchObject({ result: 'ok' });
    expect((await raw`select id from clinic_patients where pet_id = 900 order by id`).map((r) => r.id)).toEqual([500, 600]);
    expect(await sure(CLINIC2, VET2, 200)).toMatchObject([{ user_id: ANA, why: 'joined' }]);
  });

  it('does not offer again a pet this clinic already has linked', async () => {
    const { token } = await sendTo(ANA);
    await accept(ANA, token, { 500: '900' });
    await raw`insert into clinic_patients (id, provider_id, client_id, name, species_key) values (501, ${CLINIC}, 100, 'Luna', 'dog')`;
    const next = await sendTo(ANA);
    expect((await preview(ANA, next.token)).pets).toMatchObject([{ patient_id: 501, your_pets: [] }]);
  });

  it('a no is kept: the same person is not asked again', async () => {
    const { token } = await sendTo(ANA);
    expect(await as(ANA, (tx) => tx`select app_clinic_invite_decline(${token})`)).toMatchObject({ result: 'ok' });
    expect((await sendTo(ANA)).made).toEqual({ result: 'account_declined' });
    expect((await raw`select pet_id from clinic_patients where id = 500`)[0].pet_id).toBeNull();
  });

  it('three a week at most, and the earlier one stops working', async () => {
    const first = await sendTo(ANA);
    await sendTo(ANA);
    await sendTo(ANA);
    expect(await accept(ANA, first.token, { 500: 'new' })).toEqual({ result: 'revoked' });
    expect((await sendTo(ANA)).made).toEqual({ result: 'too_many' });
  });

  it('keeps to the account it names when that person opts out of emails', async () => {
    await raw`update auth_users set "emailVerified" = now() where id = ${ANA}`;
    const { made } = await sendTo(ANA);
    expect(made.email).toBe('ana@example.com');
    await as(null, (tx) => tx`select app_clinic_invite_opt_out(${made.invite_id})`);
    expect((await sendTo(ANA)).made).toMatchObject({ result: 'ok', email: null });
  });
});

it('can be undone, and applied again', async () => {
  const { token } = await (async () => {
    await pet(900, ANA, 'Mango');
    await booking(ANA, 900);
    return await sendTo(ANA);
  })();
  await accept(ANA, token, { 500: '900' });
  const file = (path: string) => readFileSync(join(MIGRATIONS_DIR, path), 'utf8');
  await raw.unsafe(file('../rollback_0222.sql'));
  expect((await raw`select pet_id from clinic_patients where id = 500`)[0].pet_id).toBe(900);
  await raw.unsafe(file('0222_clinic_history_to_account.sql'));
  const rows = await raw.unsafe(file('../verify_0222.sql'));
  expect(rows.filter((r) => r.status !== 'PASS')).toEqual([]);
});
