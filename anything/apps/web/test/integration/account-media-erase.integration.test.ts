// Account deletion erases the person's uploaded files (Storage), proven END TO END on the real tables AS pawpi_app:
// real router → DELETE /api/account → collectAccountMedia (inside the request tx, before the delete) → delete_my_account()
// / app_delete_my_account() (0062 + 0142) → COMMIT → eraseAccountMedia → app_media_refs_in_use (0165) → a FAKE Storage API.
//
// The rule under test: erase a file only when NO row that survives the deletion still uses it.
//   • A's own avatar, own dog's photo, posts on own dog, own dog's private Vet Record files → erased.
//   • A's post on B's dog (A is a FAMILY member there) survives as "Former member" by default → its photo is KEPT;
//     with delete_contributions=1 the post goes → its photo is erased.
//   • A's sighting photo on B's lost-dog report survives (reporter nulled) → KEPT.
//   • B's files are never collected, never listed, never erased.
//   • Before 0165 is applied (function missing) the account is still deleted and NOTHING is erased.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { inject } from 'vitest';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Sql } from 'postgres';
import { makeTestSql, resetDb, seedOwnerWithPet, seedPetCaregiver, seedLostReport, MIGRATIONS_DIR } from './db';

const authState = vi.hoisted(() => ({ session: null as any }));
vi.mock('@/auth', () => ({ auth: async () => authState.session }));

const BASE = 'https://proj.supabase.co';
const pub = (name: string) => `${BASE}/storage/v1/object/public/media/uploads/${name}`;

const A = { authUserId: 1, profileId: 1, username: 'ownera', petId: 1, petName: 'Rex' };
const B = { authUserId: 2, profileId: 2, username: 'ownerb', petId: 2, petName: 'Fido' };

let raw: Sql;
let api: any;
let storage: { lists: string[]; deletes: { bucket: string; prefixes: string[] }[] };

// Fake Supabase Storage: the private folder of A's dog holds the Vet Record file plus one file no row points at.
const FOLDERS: Record<string, string[]> = { 'pets/1/': ['a-vet.pdf', 'a-unsaved.jpg'], 'pets/2/': ['b-vet.pdf'] };

function installFakeStorage() {
  storage = { lists: [], deletes: [] };
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: any, init?: any) => {
    const url = String(input?.url ?? input);
    if (!url.startsWith(BASE)) return new Response('{}', { status: 200 }); // push etc.: not under test
    if (url.includes('/storage/v1/object/list/')) {
      const body = JSON.parse(init.body);
      storage.lists.push(body.prefix);
      const items = (FOLDERS[body.prefix] ?? []).map((name) => ({ id: `id-${name}`, name }));
      return new Response(JSON.stringify(items), { status: 200 });
    }
    if (init?.method === 'DELETE') {
      storage.deletes.push({ bucket: url.split('/storage/v1/object/')[1], prefixes: JSON.parse(init.body).prefixes });
      return new Response('[]', { status: 200 });
    }
    return realFetch(input, init);
  });
}

const erased = () => storage.deletes.flatMap((d) => d.prefixes.map((p) => `${d.bucket}/${p}`)).sort();
const del = (query = '') => api.request(`/account${query}`, { method: 'DELETE' });

beforeAll(async () => {
  raw = makeTestSql();
  const url = new URL(inject('TEST_DATABASE_URL'));
  url.username = 'pawpi_app';
  url.password = 'pawpi_app';
  process.env.DATABASE_URL = url.toString();
  process.env.DATABASE_SSL = 'disable';
  process.env.SUPABASE_URL = BASE;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
  ({ api } = (await import('../../__create/route-builder')) as any);
});
afterAll(async () => { await raw.end(); });
afterEach(async () => {
  vi.restoreAllMocks();
  authState.session = null;
  await resetDb(raw);
});

beforeEach(async () => {
  vi.spyOn(console, 'info').mockImplementation(() => {});
  installFakeStorage();
  await seedOwnerWithPet(raw, A);
  await seedOwnerWithPet(raw, B);
  // 0142 creates the anonymous "Former member" profile with generated ids: keep them clear of the seeded ones.
  await raw`select setval(pg_get_serial_sequence('auth_users', 'id'), 1000)`;
  await raw`select setval(pg_get_serial_sequence('user_profiles', 'id'), 1000)`;
  // A is an active FAMILY member on B's dog.
  await seedPetCaregiver(raw, { id: 1, petId: B.petId, ownerUserId: B.profileId, granteeUserId: A.profileId, role: 'family' });

  // A's files.
  await raw`update user_profiles set avatar_url = ${pub('a-avatar.jpg')} where id = ${A.profileId}`;
  await raw`update pets set avatar_url = ${pub('a-dog.jpg')} where id = ${A.petId}`;
  await raw`insert into posts (id, user_id, pet_id, caption, image_url) values (10, ${A.profileId}, ${A.petId}, 'own', ${pub('a-post-own.jpg')})`;
  await raw`insert into posts (id, user_id, pet_id, caption, image_url) values (11, ${A.profileId}, ${B.petId}, 'on Fido', ${pub('a-post-on-fido.jpg')})`;
  await raw`insert into vet_documents (pet_id, owner_user_id, name, document_type, file_url)
            values (${A.petId}, ${A.profileId}, 'lab', 'lab', 'pets/1/a-vet.pdf')`;
  await seedLostReport(raw, { id: 700, petId: B.petId, ownerUserId: B.profileId, status: 'active' });
  await raw`insert into lost_sightings (id, lost_report_id, reporter_user_id, note, photo_url)
            values (800, 700, ${A.profileId}, 'seen', ${pub('a-sighting.jpg')})`;

  // B's files — must never be touched.
  await raw`update pets set avatar_url = ${pub('b-dog.jpg')} where id = ${B.petId}`;
  await raw`insert into posts (id, user_id, pet_id, caption, image_url) values (20, ${B.profileId}, ${B.petId}, 'b', ${pub('b-post.jpg')})`;
  await raw`insert into vet_documents (pet_id, owner_user_id, name, document_type, file_url)
            values (${B.petId}, ${B.profileId}, 'lab', 'lab', 'pets/2/b-vet.pdf')`;

  authState.session = { user: { id: A.authUserId } };
});

describe('DELETE /api/account erases the uploaded files', () => {
  it('erases what only A used; keeps files on rows that survive; never touches B', async () => {
    const res = await del();
    expect(res.status).toBe(200);
    expect((await res.json()).ok).toBe(true);

    // The rows went as before …
    expect((await raw`select id from user_profiles where id = ${A.profileId}`).length).toBe(0);
    // … and the two kept rows really survive (this is why their files must stay).
    expect((await raw`select id from posts where id = 11`).length).toBe(1);
    expect((await raw`select id, reporter_user_id from lost_sightings where id = 800`)[0].reporter_user_id).toBeNull();

    expect(storage.lists).toEqual(['pets/1/']); // only A's own dog's private folder
    expect(erased()).toEqual([
      'media-private/pets/1/a-unsaved.jpg',
      'media-private/pets/1/a-vet.pdf',
      'media/uploads/a-avatar.jpg',
      'media/uploads/a-dog.jpg',
      'media/uploads/a-post-own.jpg',
    ]);
    expect(erased().some((p) => p.includes('b-'))).toBe(false);
    expect(erased()).not.toContain('media/uploads/a-post-on-fido.jpg');
    expect(erased()).not.toContain('media/uploads/a-sighting.jpg');
  });

  it("delete_contributions=1: A's post on B's dog goes, so its photo is erased too", async () => {
    const res = await del('?delete_contributions=1');
    expect(res.status).toBe(200);
    expect((await raw`select id from posts where id = 11`).length).toBe(0);
    expect(erased()).toContain('media/uploads/a-post-on-fido.jpg');
    expect(erased()).not.toContain('media/uploads/a-sighting.jpg');
    expect(erased().some((p) => p.includes('b-'))).toBe(false);
  });

  it("the OWNER deletes: the shared dog goes with everything on it (incl. the member's photo there); the member's own files stay", async () => {
    authState.session = { user: { id: B.authUserId } };
    const res = await del();
    expect(res.status).toBe(200);
    expect((await raw`select id from pets where id = ${B.petId}`).length).toBe(0);

    expect(storage.lists).toEqual(['pets/2/']);
    expect(erased()).toEqual([
      'media-private/pets/2/b-vet.pdf',
      'media/uploads/a-post-on-fido.jpg', // the member's post on the deleted dog went with the dog
      'media/uploads/a-sighting.jpg', // A's sighting on B's lost-dog report went with the report
      'media/uploads/b-dog.jpg',
      'media/uploads/b-post.jpg',
    ]);
    expect((await raw`select id from lost_sightings where id = 800`).length).toBe(0);
    // A's own files elsewhere are untouched.
    for (const own of ['a-avatar', 'a-dog', 'a-post-own', 'pets/1/']) expect(erased().some((p) => p.includes(own))).toBe(false);
  });

  it('a storage outage never fails the deletion', async () => {
    vi.mocked(globalThis.fetch).mockImplementation(async () => new Response('down', { status: 503 }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await del();
    expect(res.status).toBe(200);
    expect((await raw`select id from user_profiles where id = ${A.profileId}`).length).toBe(0);
  });

  it('before migration 0165 is applied: the account is deleted and NOTHING is erased', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await raw`alter function public.app_media_refs_in_use(text[]) rename to app_media_refs_in_use_hidden`;
    try {
      const res = await del();
      expect(res.status).toBe(200);
      expect((await raw`select id from user_profiles where id = ${A.profileId}`).length).toBe(0);
      expect(storage.deletes).toEqual([]);
    } finally {
      await raw`alter function public.app_media_refs_in_use_hidden(text[]) rename to app_media_refs_in_use`;
    }
  });
});

describe('app_media_refs_in_use (0165)', () => {
  it('answers across owners and is fail-safe on odd input', async () => {
    const [{ in_use }] = await raw`
      select app_media_refs_in_use(array[
        'uploads/b-post.jpg', 'uploads/nobody-uses-this.jpg', 'pets/2/b-vet.pdf', '', 'other/x.jpg'
      ]) as in_use`;
    expect([...in_use].sort()).toEqual(['', 'other/x.jpg', 'pets/2/b-vet.pdf', 'uploads/b-post.jpg']);
  });

  it('verify_0165.sql: every row reads PASS', async () => {
    const file = path.resolve(MIGRATIONS_DIR, '..', 'verify_0165.sql');
    const rows = await raw.unsafe(await readFile(file, 'utf8'));
    expect(rows.length).toBe(6);
    for (const r of rows) expect(`${r.ord} ${r.status}`).toBe(`${r.ord} PASS`);
  });
});
