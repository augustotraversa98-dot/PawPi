// The owner's record inbox and the per-pet forwarding address (0220 + 0221), on the REAL tables, as pawpi_app:
//   • both verify scripts read PASS on the migrated schema — they are what the human apply pipeline checks, so a
//     verify script that was never run is a migration nobody can safely apply;
//   • row security really does keep one owner's waiting documents and forwarding address from another's;
//   • app_inbound_address_pet answers for a live token, and says nothing about a revoked or invented one — which is
//     the whole security of the address: a guessed one must look exactly like a real one with nothing to say.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, afterAll, beforeEach, describe, expect, it, inject } from 'vitest';
import postgres from 'postgres';
import type { Sql } from 'postgres';
import { MIGRATIONS_DIR, makeTestSql, resetDb, seedOwnerWithPet } from './db';
import { restoreLatestNotificationTypes } from './migrate';

const readVerify = (name: string) => readFileSync(join(MIGRATIONS_DIR, '..', name), 'utf8');

const A = { authUserId: 1, profileId: 1, username: 'ownera', petId: 1, petName: 'Rex' };
const B = { authUserId: 2, profileId: 2, username: 'ownerb', petId: 2, petName: 'Bella' };

let raw: Sql;
let app: Sql;

function asApp<T>(userId: number | null, fn: (tx: Sql) => Promise<T>): Promise<T> {
  return app.begin(async (tx) => {
    await tx`select set_config('app.current_user_id', ${userId === null ? '' : String(userId)}, true)`;
    return fn(tx as unknown as Sql);
  }) as Promise<T>;
}

beforeAll(async () => {
  raw = makeTestSql();
  // Files that re-apply an older migration on the shared cluster leave notifications_type_check as that
  // migration knew it, without record_import_ready. Put the newest list back before checking it (migrate.ts).
  await restoreLatestNotificationTypes(raw);
  const url = new URL(inject('TEST_DATABASE_URL') as string);
  url.username = 'pawpi_app';
  url.password = 'pawpi_app';
  app = postgres(url.toString(), { max: 1, onnotice: () => {} });
});

afterAll(async () => {
  // Leave the cluster empty: the next file may seed the same auth_users ids in a beforeAll of its own.
  await resetDb(raw);
  await app?.end({ timeout: 5 });
  await raw?.end({ timeout: 5 });
});

beforeEach(async () => {
  await resetDb(raw);
  await seedOwnerWithPet(raw, A);
  await seedOwnerWithPet(raw, B);
});

describe('the verify scripts the apply pipeline reads', () => {
  it('every row reads PASS', async () => {
    for (const script of ['verify_0220.sql', 'verify_0221.sql']) {
      const rows = (await raw.unsafe(readVerify(script))) as unknown as { check_name: string; status: string }[];
      expect(rows.length, script).toBeGreaterThan(0);
      expect(
        rows.filter((r) => r.status !== 'PASS').map((r) => r.check_name),
        script,
      ).toEqual([]);
    }
  });
});

describe('a waiting document belongs to one person', () => {
  beforeEach(async () => {
    await raw`
      insert into pet_record_imports (owner_user_id, pet_id, source, filename, proposal, record_count, status)
      values (${A.profileId}, ${A.petId}, 'upload', 'card.pdf', '{"records":{}}'::jsonb, 1, 'review')`;
  });

  it('its owner reads it; nobody else does, and no identity reads nothing', async () => {
    expect(await asApp(A.profileId, (tx) => tx`select id from pet_record_imports`)).toHaveLength(1);
    expect(await asApp(B.profileId, (tx) => tx`select id from pet_record_imports`)).toHaveLength(0);
    expect(await asApp(null, (tx) => tx`select id from pet_record_imports`)).toHaveLength(0);
  });

  it('another person cannot answer it, and cannot park one in somebody else’s name', async () => {
    const updated = await asApp(
      B.profileId,
      (tx) => tx`update pet_record_imports set status = 'dismissed' returning id`,
    );
    expect(updated).toHaveLength(0);

    await expect(
      asApp(
        B.profileId,
        (tx) => tx`
          insert into pet_record_imports (owner_user_id, pet_id, source, filename, status)
          values (${A.profileId}, ${A.petId}, 'email', 'forged.pdf', 'pending')`,
      ),
    ).rejects.toThrow();
  });

  it('a document that arrived and has not been read yet is a legal state', async () => {
    const rows = await asApp(
      A.profileId,
      (tx) => tx`
        insert into pet_record_imports (owner_user_id, pet_id, source, filename, source_detail, status)
        values (${A.profileId}, ${A.petId}, 'email', 'lab.pdf', 'vet@clinic.example', 'pending')
        returning status, source, source_detail`,
    );
    expect(rows[0]).toMatchObject({ status: 'pending', source: 'email', source_detail: 'vet@clinic.example' });
  });

  it('an invented status or source is refused', async () => {
    for (const bad of [
      raw`insert into pet_record_imports (owner_user_id, pet_id, source, filename, status)
          values (${A.profileId}, ${A.petId}, 'upload', 'x.pdf', 'done')`,
      raw`insert into pet_record_imports (owner_user_id, pet_id, source, filename, status)
          values (${A.profileId}, ${A.petId}, 'fax', 'x.pdf', 'review')`,
    ]) {
      await expect(bad).rejects.toThrow();
    }
  });
});

describe('the forwarding address', () => {
  const TOKEN = 'abcdefghijklmnopqrstuvwxyz';

  beforeEach(async () => {
    await raw`
      insert into pet_inbound_addresses (pet_id, owner_user_id, token)
      values (${A.petId}, ${A.profileId}, ${TOKEN})`;
  });

  it('is read by its owner only', async () => {
    expect(await asApp(A.profileId, (tx) => tx`select token from pet_inbound_addresses`)).toHaveLength(1);
    expect(await asApp(B.profileId, (tx) => tx`select token from pet_inbound_addresses`)).toHaveLength(0);
  });

  it('resolves to that pet and owner while it is live', async () => {
    const rows = await raw`select * from app_inbound_address_pet(${TOKEN})`;
    expect([...rows]).toEqual([{ pet_id: A.petId, owner_user_id: A.profileId }]);
  });

  it('says nothing about a revoked token, or one that was never issued', async () => {
    expect([...(await raw`select * from app_inbound_address_pet('nosuchtokenatallzzzzzzzzzz')`)]).toEqual([]);
    await raw`update pet_inbound_addresses set revoked_at = now() where token = ${TOKEN}`;
    expect([...(await raw`select * from app_inbound_address_pet(${TOKEN})`)]).toEqual([]);
  });

  it('cannot hand the same token to a second pet, ever', async () => {
    await expect(
      raw`insert into pet_inbound_addresses (pet_id, owner_user_id, token)
          values (${B.petId}, ${B.profileId}, ${TOKEN})`,
    ).rejects.toThrow();
  });

  it('allows one live address per pet, and a new one only after the old is revoked', async () => {
    await expect(
      raw`insert into pet_inbound_addresses (pet_id, owner_user_id, token)
          values (${A.petId}, ${A.profileId}, 'secondtokenforthesamepet00')`,
    ).rejects.toThrow();

    await raw`update pet_inbound_addresses set revoked_at = now() where token = ${TOKEN}`;
    const rows = await raw`
      insert into pet_inbound_addresses (pet_id, owner_user_id, token)
      values (${A.petId}, ${A.profileId}, 'secondtokenforthesamepet00')
      returning token`;
    expect(rows[0].token).toBe('secondtokenforthesamepet00');
    // The old row is kept, so its token can never be issued again.
    expect(await raw`select count(*)::int as n from pet_inbound_addresses where pet_id = ${A.petId}`).toEqual([
      { n: 2 },
    ]);
  });

  it('goes with the pet when the pet goes', async () => {
    await raw`delete from pets where id = ${A.petId}`;
    expect(await raw`select count(*)::int as n from pet_inbound_addresses`).toEqual([{ n: 0 }]);
  });
});
