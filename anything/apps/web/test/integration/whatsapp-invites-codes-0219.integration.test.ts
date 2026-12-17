// Migration 0219 on real Postgres, at the level of its functions: an invitation sent by WhatsApp asks for the end of the
// phone, email ones work as before, bookings get a code of their own, and the undo script runs.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import { MIGRATIONS_DIR, makeTestSql, resetDb, seedProvider, seedStaff, seedUser } from './db';

const VET = 10;
const ANA = 20;
const BETO = 21;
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

async function create(last4: string | null, client = 100) {
  n += 1;
  const [token, code] = [sha(`token ${n}`), sha(`code ${n}`)];
  const made = await as(VET, (tx) =>
    last4 === null
      ? tx`select app_clinic_invite_create(${CLINIC}, ${client}, ${code}, ${token}, 30)`
      : tx`select app_clinic_invite_create(${CLINIC}, ${client}, ${code}, ${token}, 30, ${last4})`);
  return { made, token, code };
}
const accept = (user: number, hash: string, digits: string | null = null) =>
  as(user, (tx) => tx`select app_clinic_invite_accept(${hash}, '{}'::jsonb, ${digits === null ? null : sha(`${hash}:${digits}`)})`);
const preview = (user: number | null, hash: string) => as(user, (tx) => tx`select app_clinic_invite_preview(${hash})`);

beforeAll(() => {
  raw = makeTestSql();
});
afterAll(async () => {
  await resetDb(raw);
  await raw.end();
});
beforeEach(async () => {
  await resetDb(raw);
  for (const [id, username] of [[VET, 'vet'], [ANA, 'ana'], [BETO, 'beto']] as const)
    await seedUser(raw, { authUserId: id, profileId: id, username });
  await seedProvider(raw, { providerId: CLINIC, ownerUserProfileId: VET, slug: 'patitas', status: 'published' });
  await seedStaff(raw, { providerId: CLINIC, userProfileId: VET, role: 'owner' });
  await raw`insert into clinic_clients (id, provider_id, name, email, phone) values (100, ${CLINIC}, 'Ana', null, '+54 9 11 4444-5555')`;
  await raw`insert into clinic_patients (id, provider_id, client_id, name, species_key) values (500, ${CLINIC}, 100, 'Mango', 'dog')`;
});

describe('an invitation by WhatsApp', () => {
  it('goes to a client with no email, and opens with the end of the phone', async () => {
    const { made, token, code } = await create('5555');
    expect(made).toMatchObject({ result: 'ok', email: null });
    expect(await preview(null, token)).toMatchObject({ channel: 'whatsapp', email_hint: null, needs_phone_digits: null });
    expect(await preview(ANA, code)).toMatchObject({ needs_email_code: false, needs_phone_digits: true });
    expect(await accept(ANA, code)).toEqual({ result: 'confirm_phone' });
    expect(await accept(ANA, code, '1234')).toEqual({ result: 'phone_wrong' });
    expect(await accept(ANA, code, '5555')).toMatchObject({ result: 'ok' });
    expect(await accept(BETO, code, '5555')).toEqual({ result: 'used' });
  });

  it('ends after five wrong answers, whoever gives them', async () => {
    const { token } = await create('5555');
    for (const user of [BETO, ANA, BETO, ANA]) expect((await accept(user, token, '0000')).result).toBe('phone_wrong');
    expect((await accept(BETO, token, '0000')).result).toBe('revoked');
    expect((await accept(ANA, token, '5555')).result).toBe('revoked');
  });

  it('cannot be turned into an email check, and needs no digits from the mailbox on file', async () => {
    const [{ email }] = await raw`select email from auth_users where id = ${ANA}`;
    await raw`update clinic_clients set email = ${email} where id = 100`;
    const { token } = await create('5555');
    expect(await as(BETO, (tx) => tx`select app_clinic_invite_confirm_start(${token}, ${sha('x')})`)).toEqual({ result: 'confirm_phone' });
    await raw`update auth_users set "emailVerified" = now() where id = ${ANA}`;
    expect(await preview(ANA, token)).toMatchObject({ needs_phone_digits: false });
    expect(await accept(ANA, token)).toMatchObject({ result: 'ok' });
  });

  it('refuses digits that are not on the file, and counts for the weekly limit', async () => {
    for (const bad of ['9999', '55', 'abcd']) expect((await create(bad)).made.result).toBe('no_phone');
    for (let i = 0; i < 3; i += 1) expect((await create('5555')).made.result).toBe('ok');
    expect((await create('5555')).made.result).toBe('too_many');
  });
});

describe('an invitation by email works as before', () => {
  it('with the call the live code makes', async () => {
    expect((await create(null)).made.result).toBe('no_email');
    await raw`update clinic_clients set email = 'otra@example.com' where id = 100`;
    const { made, token } = await create(null);
    expect(made).toMatchObject({ result: 'ok', email: 'otra@example.com' });
    expect(await preview(ANA, token)).toMatchObject({ channel: 'email', email_hint: 'o***@example.com', needs_email_code: true, needs_phone_digits: false });
    expect(await accept(ANA, token)).toEqual({ result: 'confirm_email' });
    expect(await accept(ANA, token, '5555')).toEqual({ result: 'confirm_expired' });
    const [invite] = await raw`select channel, sent_at from clinic_owner_invites`;
    expect(invite).toEqual({ channel: 'email', sent_at: null });
  });
});

describe('booking codes', () => {
  it('are random, readable and different for every booking', async () => {
    const codes = (await raw`select app_new_booking_code() as code from generate_series(1, 2000)`).map((r) => r.code);
    expect(codes.filter((code) => !/^[2-9A-HJKMNP-TV-Z]{4}-[2-9A-HJKMNP-TV-Z]{4}$/.test(code))).toEqual([]);
    expect(new Set(codes).size).toBe(2000);
    await raw`insert into clinic_appointments (provider_id, client_id, appointment_date, external_number)
              select ${CLINIC}, 100, '2026-12-20', 'T-' || n from generate_series(1, 3) n`;
    const rows = await raw`select booking_code from clinic_appointments`;
    expect(new Set(rows.map((r) => r.booking_code)).size).toBe(3);
  });
});

it('can be undone, and applied again', async () => {
  const file = (path: string) => readFileSync(join(MIGRATIONS_DIR, path), 'utf8');
  await create('5555');
  await raw
    .begin(async (tx) => {
      await tx.unsafe(file('../rollback_0219.sql'));
      const [{ left }] = await tx`select count(*)::int as left from information_schema.columns
        where table_schema = 'public' and column_name in ('booking_code', 'external_number', 'phone_last4')`;
      expect(left).toBe(0);
      const before = await tx.unsafe(file('../verify_0215.sql'));
      expect(before.filter((r: any) => r.status !== 'PASS')).toEqual([]);
      expect((await tx.unsafe(file('../verify_0219.sql'))).some((r: any) => r.status !== 'PASS')).toBe(true);
      await tx.unsafe(file('0219_whatsapp_invites_booking_codes.sql'));
      const after = await tx.unsafe(file('../verify_0219.sql'));
      expect(after.filter((r: any) => r.status !== 'PASS')).toEqual([]);
      throw new Error('undo the test');
    })
    .catch((e) => {
      if (e.message !== 'undo the test') throw e;
    });
});
