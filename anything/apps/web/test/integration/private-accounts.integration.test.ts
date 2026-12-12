// Private accounts with follow requests (migration 0192), proven on real Postgres AS pawpi_app and through the real
// Hono router.
//
//   OWNER     private account, dog Rex (breed + birthday set), one moment with a paw and a bark.
//   FAMILY    active family member of Rex (no dog of their own).
//   FOLLOWER  dog Luna, an accepted follower of Rex.
//   STRANGER  dog Milo, follows nobody.
//   PUBLIC    public account, dog Duke, followed by Milo.
//
// Headline proofs: a stranger reads no moment, paw, bark or follow of a private dog at the DATABASE; the follow request
// round-trip works and lands in the bell; and in BOTH modes nobody but the owner (and their family) reads health data,
// not even an accepted follower.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { inject } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import type { Sql } from "postgres";
import {
  makeTestSql,
  resetDb,
  seedAllergy,
  seedBark,
  seedFollow,
  seedFoodLog,
  seedMedicalProfile,
  seedOwnerWithPet,
  seedPaw,
  seedPetCaregiver,
  seedPost,
  seedRoutine,
  seedUser,
  seedVaccination,
  seedVetNote,
} from "./db";
import { MIGRATIONS_DIR, restoreLatestNotificationTypes } from "./migrate";

const authState = vi.hoisted(() => ({ session: null as any }));
vi.mock("@/auth", () => ({ auth: async () => authState.session }));

const OWNER = { authUserId: 1, profileId: 1, username: "owner", fullName: "Olivia", petId: 1, petName: "Rex" };
const FAMILY = { authUserId: 2, profileId: 2, username: "family" };
const FOLLOWER = { authUserId: 3, profileId: 3, username: "follower", fullName: "Fede", petId: 3, petName: "Luna" };
const STRANGER = { authUserId: 4, profileId: 4, username: "stranger", fullName: "Sam", petId: 4, petName: "Milo" };
const PUBLIC = { authUserId: 5, profileId: 5, username: "public", fullName: "Pia", petId: 5, petName: "Duke" };

let raw: Sql;
let app: Sql;
let api: any;

const as = (u: { authUserId: number }) => { authState.session = { user: { id: u.authUserId } }; };
function asApp<T>(userId: number | null, fn: (tx: Sql) => Promise<T>): Promise<T> {
  return app.begin(async (tx) => {
    await tx`select set_config('app.current_user_id', ${userId === null ? "" : String(userId)}, true)`;
    return fn(tx as unknown as Sql);
  }) as Promise<T>;
}
const json = async (res: Response) => res.json() as Promise<any>;
const call = (path: string, method = "GET", body?: unknown) =>
  api.request(path, {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const setPrivate = (u: { profileId: number }, value: boolean) =>
  raw`update user_profiles set is_private = ${value} where id = ${u.profileId}`;

beforeAll(async () => {
  raw = makeTestSql();
  const url = new URL(inject("TEST_DATABASE_URL"));
  url.username = "pawpi_app";
  url.password = "pawpi_app";
  process.env.DATABASE_URL = url.toString();
  process.env.DATABASE_SSL = "disable";
  app = postgres({ host: url.hostname, port: Number(url.port), database: url.pathname.replace(/^\//, ""), username: "pawpi_app", password: "pawpi_app", max: 1, onnotice: () => {} });
  ({ api } = (await import("../../__create/route-builder")) as any);
  // Other files re-apply older migrations that rewrite the notification type list without follow_request / follow_accepted.
  await restoreLatestNotificationTypes(raw);
});
afterAll(async () => { await app.end(); await raw.end(); });
afterEach(async () => { await resetDb(raw); authState.session = null; });

beforeEach(async () => {
  for (const u of [OWNER, FOLLOWER, STRANGER, PUBLIC]) await seedOwnerWithPet(raw, u);
  await seedUser(raw, FAMILY);
  await raw`update pets set breed = 'Labrador', species = 'dog', birthday = '2021-03-01', gender = 'male' where id = ${OWNER.petId}`;
  await seedPetCaregiver(raw, { id: 1, petId: OWNER.petId, ownerUserId: OWNER.profileId, granteeUserId: FAMILY.profileId, role: "family" });
  await seedFollow(raw, { followerPetId: FOLLOWER.petId, followedPetId: OWNER.petId });
  await seedFollow(raw, { followerPetId: STRANGER.petId, followedPetId: PUBLIC.petId });
  await seedPost(raw, { postId: 1, userId: OWNER.profileId, petId: OWNER.petId, caption: "rex at the park" });
  await seedPost(raw, { postId: 2, userId: PUBLIC.profileId, petId: PUBLIC.petId, caption: "duke" });
  await seedPaw(raw, { postId: 1, userId: FOLLOWER.profileId });
  await seedBark(raw, { barkId: 1, postId: 1, userId: FOLLOWER.profileId, text: "so cute" });
  await setPrivate(OWNER, true);
});

const visible = (u: { profileId: number }) =>
  asApp(u.profileId, async (tx) => ({
    posts: (await tx`select id from posts where pet_id = ${OWNER.petId}`).length,
    paws: (await tx`select 1 from post_paws where post_id = 1`).length,
    barks: (await tx`select 1 from post_barks where post_id = 1`).length,
    follows: (await tx`select 1 from pet_follows where followed_pet_id = ${OWNER.petId} or follower_pet_id = ${OWNER.petId}`).length,
  }));

describe("what the database shows of a private dog", () => {
  it("a stranger reads no moment, paw, bark or follow of it", async () => {
    expect(await visible(STRANGER)).toEqual({ posts: 0, paws: 0, barks: 0, follows: 0 });
  });

  it("the owner, family and an accepted follower read all of it", async () => {
    for (const u of [OWNER, FAMILY, FOLLOWER]) {
      expect(await visible(u), u.username).toEqual({ posts: 1, paws: 1, barks: 1, follows: 1 });
    }
  });

  it("with no identity nothing is read", async () => {
    const rows = await asApp(null, (tx) => tx`select id from posts`);
    expect(rows).toHaveLength(0);
  });

  it("a public account is unchanged: anyone signed in reads its moments and follows", async () => {
    await setPrivate(OWNER, false);
    expect(await visible(STRANGER)).toEqual({ posts: 1, paws: 1, barks: 1, follows: 1 });
    const duke = await asApp(OWNER.profileId, (tx) => tx`select id from posts where pet_id = ${PUBLIC.petId}`);
    expect(duke).toHaveLength(1);
  });

  it("a stranger cannot follow a private dog directly; only an accepted request gets in", async () => {
    await expect(
      asApp(STRANGER.profileId, (tx) => tx`insert into pet_follows (follower_pet_id, followed_pet_id) values (${STRANGER.petId}, ${OWNER.petId})`),
    ).rejects.toThrow(/private/);
    const [req] = await asApp(STRANGER.profileId, (tx) => tx`
      insert into pet_follow_requests (requester_pet_id, target_pet_id, requester_user_id)
      values (${STRANGER.petId}, ${OWNER.petId}, ${STRANGER.profileId}) returning id`);
    // The asker cannot accept their own request; the owner can.
    expect((await asApp(STRANGER.profileId, (tx) => tx`select app_accept_follow_request(${req.id}) as r`))[0].r).toBeNull();
    expect((await asApp(OWNER.profileId, (tx) => tx`select app_accept_follow_request(${req.id}) as r`))[0].r).toBe(STRANGER.profileId);
    expect(await visible(STRANGER)).toEqual({ posts: 1, paws: 1, barks: 1, follows: 2 });
  });

  it("requests: only towards a private account, in your own name, seen only by the two sides", async () => {
    const ask = (u: { profileId: number }, from: number, to: number, by = u.profileId) =>
      asApp(u.profileId, (tx) => tx`
        insert into pet_follow_requests (requester_pet_id, target_pet_id, requester_user_id) values (${from}, ${to}, ${by}) returning id`);
    await expect(ask(STRANGER, STRANGER.petId, PUBLIC.petId)).rejects.toThrow(/row-level security/);
    await expect(ask(STRANGER, FOLLOWER.petId, OWNER.petId)).rejects.toThrow(/row-level security/);
    await expect(ask(STRANGER, STRANGER.petId, OWNER.petId, FOLLOWER.profileId)).rejects.toThrow(/row-level security/);
    await ask(STRANGER, STRANGER.petId, OWNER.petId);
    for (const u of [OWNER, FAMILY, STRANGER]) {
      expect(await asApp(u.profileId, (tx) => tx`select id from pet_follow_requests`), u.username).toHaveLength(1);
    }
    for (const u of [FOLLOWER, PUBLIC]) {
      expect(await asApp(u.profileId, (tx) => tx`select id from pet_follow_requests`), u.username).toHaveLength(0);
      expect(await asApp(u.profileId, (tx) => tx`delete from pet_follow_requests returning id`), u.username).toHaveLength(0);
    }
  });

  it("going public accepts every pending request", async () => {
    await raw`insert into pet_follow_requests (requester_pet_id, target_pet_id, requester_user_id) values (${STRANGER.petId}, ${OWNER.petId}, ${STRANGER.profileId})`;
    const [{ accepted }] = await asApp(OWNER.profileId, (tx) => tx`select app_set_account_private(false) as accepted`);
    expect(accepted).toBe(1);
    expect(await raw`select 1 from pet_follow_requests`).toHaveLength(0);
    expect(await raw`select 1 from pet_follows where follower_pet_id = ${STRANGER.petId} and followed_pet_id = ${OWNER.petId}`).toHaveLength(1);
  });
});

describe("health data is never shared, public or private", () => {
  beforeEach(async () => {
    await seedFoodLog(raw, { logId: 1, petId: OWNER.petId, ownerUserId: OWNER.profileId });
    await seedRoutine(raw, { routineId: 1, petId: OWNER.petId, ownerUserId: OWNER.profileId });
    await seedAllergy(raw, { allergyId: 1, petId: OWNER.petId, ownerUserId: OWNER.profileId });
    await seedMedicalProfile(raw, { profileRowId: 1, petId: OWNER.petId, ownerUserId: OWNER.profileId });
    await seedVaccination(raw, { vaxId: 1, petId: OWNER.petId, ownerUserId: OWNER.profileId });
    await seedVetNote(raw, { noteId: 1, petId: OWNER.petId, ownerUserId: OWNER.profileId });
  });

  const healthRows = (u: { profileId: number }) =>
    asApp(u.profileId, async (tx) => ({
      food: (await tx`select 1 from health_food_logs`).length,
      routines: (await tx`select 1 from routines`).length,
      allergies: (await tx`select 1 from pet_allergies`).length,
      medical: (await tx`select 1 from pet_medical_profiles`).length,
      vaccinations: (await tx`select 1 from pet_vaccinations`).length,
      vetNotes: (await tx`select 1 from vet_notes`).length,
    }));
  const NONE = { food: 0, routines: 0, allergies: 0, medical: 0, vaccinations: 0, vetNotes: 0 };
  const ALL = { food: 1, routines: 1, allergies: 1, medical: 1, vaccinations: 1, vetNotes: 1 };

  for (const isPrivate of [true, false]) {
    it(`${isPrivate ? "private" : "public"} account: an accepted follower and a stranger read none of it; the owner reads all`, async () => {
      await setPrivate(OWNER, isPrivate);
      expect(await healthRows(FOLLOWER)).toEqual(NONE);
      expect(await healthRows(STRANGER)).toEqual(NONE);
      expect(await healthRows(PUBLIC)).toEqual(NONE);
      expect(await healthRows(OWNER)).toEqual(ALL);
    });
  }

  it("no health table has a rule that lets any signed-in person, or a follower, read it", async () => {
    const tables = await raw<{ tablename: string }[]>`
      select tablename from pg_tables
      where schemaname = 'public'
        and (tablename like 'health\\_%' or tablename in (
          'pet_allergies','pet_conditions','pet_lab_results','pet_surgeries','pet_medical_profiles','pet_vaccinations',
          'pet_medications','vet_notes','vet_documents','vet_care_plans','routines','reminder_dismissals','prescriptions'))
    `;
    expect(tables.length).toBeGreaterThan(15);
    const leaky = await raw<{ tablename: string; policyname: string }[]>`
      select tablename, policyname from pg_policies
      where schemaname = 'public'
        and tablename = any(${tables.map((t) => t.tablename)})
        and cmd in ('SELECT', 'ALL')
        and (btrim(coalesce(qual, '')) = '(current_app_user_id() IS NOT NULL)'
             or coalesce(qual, '') like '%pet_follows%'
             or coalesce(qual, '') like '%app_can_view_pet%')
    `;
    expect(leaky).toEqual([]);
    const unforced = await raw<{ relname: string }[]>`
      select relname from pg_class
      where relnamespace = 'public'::regnamespace and relname = any(${tables.map((t) => t.tablename)})
        and not (relrowsecurity and relforcerowsecurity)
    `;
    expect(unforced).toEqual([]);
  });
});

describe("through the app", () => {
  it("a stranger sees only the name, handle and photo of a private dog, and no counts or moments", async () => {
    as(STRANGER);
    const res = await call(`/pets/${OWNER.petId}/profile?viewerPetId=${STRANGER.petId}`);
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.privateLocked).toBe(true);
    expect(body.isPrivate).toBe(true);
    expect(Object.keys(body.pet).sort()).toEqual(["avatar_url", "handle", "id", "name"]);
    expect(body.pet.name).toBe("Rex");
    expect(body.stats).toBeNull();
    expect(body.posts).toEqual([]);
    expect(body.followRequested).toBe(false);
    const list = await call(`/pets/${OWNER.petId}/follows?rel=followers`);
    expect(list.status).toBe(403);
    expect((await json(list)).code).toBe("private_account");
  });

  it("an accepted follower and the owner see the full profile", async () => {
    for (const u of [FOLLOWER, OWNER]) {
      as(u);
      const body = await json(await call(`/pets/${OWNER.petId}/profile?viewerPetId=${u.petId}`));
      expect(body.privateLocked, u.username).toBe(false);
      expect(body.isPrivate).toBe(true);
      expect(body.pet.breed).toBe("Labrador");
      expect(body.stats.followers).toBe(1);
    }
  });

  it("follow → request in the bell → accept → the asker is told and sees the dog", async () => {
    as(STRANGER);
    const asked = await call(`/pets/${OWNER.petId}/follow`, "POST", { followerPetId: STRANGER.petId });
    expect(asked.status).toBe(200);
    expect(await json(asked)).toEqual({ following: false, requested: true, followersCount: null });
    expect(await raw`select 1 from pet_follows where follower_pet_id = ${STRANGER.petId} and followed_pet_id = ${OWNER.petId}`).toHaveLength(0);
    expect((await json(await call(`/pets/${OWNER.petId}/profile?viewerPetId=${STRANGER.petId}`))).followRequested).toBe(true);
    // Asking twice is one request and one notification.
    await call(`/pets/${OWNER.petId}/follow`, "POST", { followerPetId: STRANGER.petId });
    const bell = await raw`select recipient_user_id, actor_user_id, subject_ref from notifications where type = 'follow_request'`;
    expect(bell).toEqual([{ recipient_user_id: OWNER.profileId, actor_user_id: STRANGER.profileId, subject_ref: String(STRANGER.petId) }]);

    // Family sees the request too; the stranger does not get it in their list.
    as(STRANGER);
    expect((await json(await call("/follow-requests"))).requests).toEqual([]);
    as(FAMILY);
    const { requests } = await json(await call("/follow-requests"));
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ target_pet_id: OWNER.petId, requester_pet_id: STRANGER.petId, requester_pet_name: "Milo", requester_name: "Sam" });

    // The asker cannot answer it.
    as(STRANGER);
    expect((await call(`/follow-requests/${requests[0].id}`, "POST", { action: "accept" })).status).toBe(404);

    as(OWNER);
    const ok = await call(`/follow-requests/${requests[0].id}`, "POST", { action: "accept" });
    expect(await json(ok)).toEqual({ ok: true, status: "accepted" });
    const told = await raw`select recipient_user_id, actor_user_id, subject_ref from notifications where type = 'follow_accepted'`;
    expect(told).toEqual([{ recipient_user_id: STRANGER.profileId, actor_user_id: OWNER.profileId, subject_ref: String(OWNER.petId) }]);

    as(STRANGER);
    const now = await json(await call(`/pets/${OWNER.petId}/profile?viewerPetId=${STRANGER.petId}`));
    expect(now.privateLocked).toBe(false);
    expect(now.isFollowing).toBe(true);
    expect(now.pet.breed).toBe("Labrador");
  });

  it("decline removes the request; unfollow withdraws a pending one", async () => {
    as(STRANGER);
    await call(`/pets/${OWNER.petId}/follow`, "POST", { followerPetId: STRANGER.petId });
    as(OWNER);
    const [{ id }] = (await json(await call("/follow-requests"))).requests;
    expect(await json(await call(`/follow-requests/${id}`, "POST", { action: "decline" }))).toEqual({ ok: true, status: "declined" });
    expect(await raw`select 1 from pet_follow_requests`).toHaveLength(0);
    expect(await raw`select 1 from pet_follows where follower_pet_id = ${STRANGER.petId} and followed_pet_id = ${OWNER.petId}`).toHaveLength(0);

    as(STRANGER);
    await call(`/pets/${OWNER.petId}/follow`, "POST", { followerPetId: STRANGER.petId });
    const out = await call(`/pets/${OWNER.petId}/follow`, "DELETE", { followerPetId: STRANGER.petId });
    expect(await json(out)).toEqual({ following: false, followersCount: null });
    expect(await raw`select 1 from pet_follow_requests`).toHaveLength(0);
  });

  it("an accepted follower who unfollows is locked out again", async () => {
    as(FOLLOWER);
    const out = await json(await call(`/pets/${OWNER.petId}/follow`, "DELETE", { followerPetId: FOLLOWER.petId }));
    expect(out).toEqual({ following: false, followersCount: null });
    expect((await json(await call(`/pets/${OWNER.petId}/profile?viewerPetId=${FOLLOWER.petId}`))).privateLocked).toBe(true);
  });

  it("following a public dog is unchanged (instant, no request)", async () => {
    as(FOLLOWER);
    const res = await json(await call(`/pets/${PUBLIC.petId}/follow`, "POST", { followerPetId: FOLLOWER.petId }));
    expect(res).toEqual({ following: true, followersCount: 2 });
    expect(await raw`select 1 from pet_follow_requests`).toHaveLength(0);
  });

  it("the setting: read, switch to public (pending requests accepted), switch back", async () => {
    as(STRANGER);
    await call(`/pets/${OWNER.petId}/follow`, "POST", { followerPetId: STRANGER.petId });
    as(OWNER);
    expect(await json(await call("/me/account-privacy"))).toEqual({ isPrivate: true, available: true });
    expect(await json(await call("/me/account-privacy", "PUT", { isPrivate: false }))).toEqual({ isPrivate: false, accepted: 1 });
    expect(await raw`select 1 from pet_follows where follower_pet_id = ${STRANGER.petId} and followed_pet_id = ${OWNER.petId}`).toHaveLength(1);
    expect(await json(await call("/me/account-privacy", "PUT", { isPrivate: true }))).toEqual({ isPrivate: true, accepted: 0 });
    expect((await call("/me/account-privacy", "PUT", { isPrivate: "yes" })).status).toBe(400);
    expect((await raw`select is_private from user_profiles where id = ${OWNER.profileId}`)[0].is_private).toBe(true);
  });

  it("search finds a private dog by name but never by breed, and does not return its breed", async () => {
    as(STRANGER);
    const byName = await json(await call("/search?q=Rex"));
    expect(byName.pets).toHaveLength(1);
    expect(byName.pets[0]).toMatchObject({ name: "Rex", breed: null, species: null });
    expect((await json(await call("/search?q=Labrador"))).pets).toEqual([]);
    as(FOLLOWER);
    expect((await json(await call("/search?q=Labrador"))).pets).toHaveLength(1);
  });

  it("discover does not promote a private dog to a stranger", async () => {
    as(STRANGER);
    const { profiles } = await json(await call("/discover"));
    expect(profiles.map((p: any) => p.id)).not.toContain(OWNER.petId);
    as(FOLLOWER);
    const seen = await json(await call("/discover"));
    expect(seen.profiles.map((p: any) => p.id)).toContain(OWNER.petId);
  });
});

describe("migration", () => {
  it("verify_0192 passes, and the migration is safe to run again", async () => {
    await raw.unsafe(readFileSync(join(MIGRATIONS_DIR, "0192_private_accounts.sql"), "utf8"));
    const rows = (await raw.unsafe(readFileSync(join(MIGRATIONS_DIR, "..", "verify_0192.sql"), "utf8"))) as any[];
    expect(rows.length).toBe(8);
    expect(rows.filter((r) => r.status !== "PASS")).toEqual([]);
    // Re-running 0192 put back its older follow guard / accept function; 0203 tightened them. Restore the latest state so
    // files that run after this one see what production has.
    await raw.unsafe(readFileSync(join(MIGRATIONS_DIR, "0203_sharing_isolation.sql"), "utf8"));
  });
});
