// Pet sharing is PER PET and never transitive — Tats's multi-owner scenario (2026-12-12), proven through the REAL Hono
// router and directly as pawpi_app on real Postgres. Migration 0203 closes the gaps this file found.
//
//   Juan      owns Phoebe, shares it with Ines (family).
//   Ines      owns Buddy, shares it with Catalina (family). Ines also co-manages Phoebe.
//   Catalina  owns P2 and Peachy, co-manages Buddy.
//
// Must hold everywhere: Juan never reaches Buddy / P2 / Peachy; Catalina never reaches Phoebe; Ines reaches Phoebe + Buddy
// but not P2 / Peachy. Revoking (or leaving) a share removes that one pet everywhere and touches nothing else.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { inject } from "vitest";
import postgres from "postgres";
import type { Sql } from "postgres";
import { makeTestSql, resetDb, seedOwnerWithPet, seedPetCaregiver, seedRoutineRow, seedFoodLogRow, seedPost } from "./db";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MIGRATIONS_DIR, restoreLatestNotificationTypes } from "./migrate";

const MIGRATION_0203 = () => readFileSync(join(MIGRATIONS_DIR, "0203_sharing_isolation.sql"), "utf8");

const authState = vi.hoisted(() => ({ session: null as any }));
vi.mock("@/auth", () => ({ auth: async () => authState.session }));

const JUAN = { authUserId: 1, profileId: 1, username: "juan", petId: 1, petName: "Phoebe" };
const INES = { authUserId: 2, profileId: 2, username: "ines", petId: 2, petName: "Buddy" };
const CATA = { authUserId: 3, profileId: 3, username: "catalina", petId: 3, petName: "P2" };
const PHOEBE = 1, BUDDY = 2, P2 = 3, PEACHY = 4;
const ALL_PETS = [PHOEBE, BUDDY, P2, PEACHY];
const PHOEBE_GRANT = 1, BUDDY_GRANT = 2;

// Who may reach which pet (owner or active grant), before any revoke.
const EXPECTED: Record<string, number[]> = {
  juan: [PHOEBE],
  ines: [PHOEBE, BUDDY],
  catalina: [BUDDY, P2, PEACHY],
};
const USERS = [JUAN, INES, CATA];

let raw: Sql;
let app: Sql;
let api: any;

const as = (u: { authUserId: number }) => { authState.session = { user: { id: u.authUserId } }; };
const call = (path: string, method = "GET", body?: unknown) =>
  api.request(path, {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const json = async (res: Response) => res.json();
function asApp<T>(userId: number, fn: (tx: Sql) => Promise<T>): Promise<T> {
  return app.begin(async (tx) => {
    await tx`select set_config('app.current_user_id', ${String(userId)}, true)`;
    return fn(tx);
  });
}
const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);

beforeAll(async () => {
  raw = makeTestSql();
  const url = new URL(inject("TEST_DATABASE_URL"));
  url.username = "pawpi_app";
  url.password = "pawpi_app";
  process.env.DATABASE_URL = url.toString();
  process.env.DATABASE_SSL = "disable";
  app = postgres({ host: url.hostname, port: Number(url.port), database: url.pathname.replace(/^\//, ""), username: "pawpi_app", password: "pawpi_app", max: 1, onnotice: () => {} });
  ({ api } = (await import("../../__create/route-builder")) as any);
  await restoreLatestNotificationTypes(raw);
  // Some files re-run older migrations (0049, 0094, 0102, 0192…) that rewrite the policies 0203 tightens: start from the latest.
  await raw.unsafe(MIGRATION_0203());
});
afterAll(async () => { await app.end(); await raw.end(); });
afterEach(async () => { await resetDb(raw); authState.session = null; });

beforeEach(async () => {
  for (const u of USERS) await seedOwnerWithPet(raw, u);
  await raw`insert into pets (id, owner_user_id, name, handle) values (${PEACHY}, ${CATA.profileId}, 'Peachy', 'catalina-peachy')`;
  await seedPetCaregiver(raw, { id: PHOEBE_GRANT, petId: PHOEBE, ownerUserId: JUAN.profileId, granteeUserId: INES.profileId, role: "family" });
  await seedPetCaregiver(raw, { id: BUDDY_GRANT, petId: BUDDY, ownerUserId: INES.profileId, granteeUserId: CATA.profileId, role: "family" });
  const owners: Record<number, number> = { [PHOEBE]: 1, [BUDDY]: 2, [P2]: 3, [PEACHY]: 3 };
  for (const pet of ALL_PETS) {
    await seedRoutineRow(raw, { id: pet, petId: pet, ownerUserId: owners[pet] });
    await seedFoodLogRow(raw, { id: pet, petId: pet, ownerUserId: owners[pet] });
    await seedPost(raw, { postId: pet, userId: owners[pet], petId: pet });
    await raw`insert into pet_medical_profiles (pet_id, owner_user_id) values (${pet}, ${owners[pet]})`;
  }
  for (const t of ["pets", "pet_caregivers", "health_food_logs", "routines", "posts", "user_profiles", "pet_follow_requests"]) {
    await raw.unsafe(`select setval(pg_get_serial_sequence('${t}', 'id'), 10000)`);
  }
});

/** Every pet the user can reach, measured through each surface separately. */
async function reach(u: typeof JUAN) {
  as(u);
  const list = (await json(await call("/pets?include_shared=1"))).pets.map((p: any) => p.id);
  const detail: number[] = [];
  const routines: number[] = [];
  const foodLogs: number[] = [];
  for (const pet of ALL_PETS) {
    if ((await call(`/pets/${pet}`)).status === 200) detail.push(pet);
    const r = await call(`/routines?petId=${pet}`);
    if (r.status === 200 && (await json(r)).routines.length > 0) routines.push(pet);
    const f = await call(`/health/food-logs?petId=${pet}`);
    if (f.status === 200 && JSON.stringify(await json(f)).includes(`"pet_id":${pet}`)) foodLogs.push(pet);
  }
  const household = (await json(await call("/household"))).dogs.map((d: any) => d.id);
  const db = await asApp(u.profileId, async (tx) => ({
    access: (await tx`select id from pets where app_owns_pet(id) or app_user_has_pet_access(id)`).map((r) => r.id),
    routines: (await tx`select distinct pet_id from routines`).map((r) => r.pet_id),
    food: (await tx`select distinct pet_id from health_food_logs`).map((r) => r.pet_id),
    medical: (await tx`select distinct pet_id from pet_medical_profiles`).map((r) => r.pet_id),
  }));
  return {
    list: sorted(list), detail, routines, foodLogs, household: sorted(household),
    dbAccess: sorted(db.access), dbRoutines: sorted(db.routines), dbFood: sorted(db.food), dbMedical: sorted(db.medical),
  };
}
const allSurfaces = (pets: number[]) => {
  const s = sorted(pets);
  return { list: s, detail: s, routines: s, foodLogs: s, household: s, dbAccess: s, dbRoutines: s, dbFood: s, dbMedical: s };
};

describe("Juan / Ines / Catalina: every surface is per pet", () => {
  for (const u of USERS) {
    it(`${u.username} reaches exactly ${EXPECTED[u.username].join(", ")} on every surface`, async () => {
      expect(await reach(u)).toEqual(allSurfaces(EXPECTED[u.username]));
    });
  }

  it("Ines cannot pass Phoebe on to Catalina (only the owner shares)", async () => {
    as(INES);
    const res = await call("/pet-caregivers", "POST", { petId: PHOEBE, role: "family", granteeUsername: CATA.username });
    expect(res.status).toBeGreaterThanOrEqual(400);
    await expect(asApp(INES.profileId, (tx) =>
      tx`insert into pet_caregivers (pet_id, owner_user_id, grantee_user_id, role, status) values (${PHOEBE}, ${INES.profileId}, ${CATA.profileId}, 'family', 'active')`,
    )).rejects.toThrow();
    expect(await raw`select 1 from pet_caregivers where pet_id = ${PHOEBE} and grantee_user_id = ${CATA.profileId}`).toHaveLength(0);
  });

  it("each person only sees the grants that name them or that they issued", async () => {
    as(JUAN);
    expect((await json(await call(`/pet-caregivers?petId=${BUDDY}`))).grants).toEqual([]);
    as(CATA);
    expect((await json(await call(`/pet-caregivers?petId=${PHOEBE}`))).grants).toEqual([]);
    expect((await json(await call("/pet-caregivers?mine=true"))).grants.map((g: any) => g.pet_id)).toEqual([BUDDY]);
    const seen = await asApp(JUAN.profileId, (tx) => tx`select pet_id from pet_caregivers`);
    expect(seen.map((r) => r.pet_id)).toEqual([PHOEBE]);
  });
});

describe("revoke and leave remove one pet everywhere, and nothing else", () => {
  it("Juan revokes Ines: Phoebe disappears for her; Buddy and Catalina are untouched", async () => {
    as(JUAN);
    expect((await call(`/pet-caregivers/${PHOEBE_GRANT}`, "DELETE")).status).toBe(200);
    expect(await reach(INES)).toEqual(allSurfaces([BUDDY]));
    expect(await reach(CATA)).toEqual(allSurfaces(EXPECTED.catalina));
    expect(await reach(JUAN)).toEqual(allSurfaces(EXPECTED.juan));
  });

  it("Catalina leaves Buddy: she keeps only her own dogs; Ines keeps Phoebe", async () => {
    as(CATA);
    expect((await call(`/pet-caregivers/${BUDDY_GRANT}/leave`, "POST")).status).toBe(200);
    expect(await reach(CATA)).toEqual(allSurfaces([P2, PEACHY]));
    expect(await reach(INES)).toEqual(allSurfaces(EXPECTED.ines));
  });

  it("an expired grant gives nothing, without anyone revoking it", async () => {
    await raw`update pet_caregivers set expires_at = now() - interval '1 minute' where id = ${BUDDY_GRANT}`;
    expect(await reach(CATA)).toEqual(allSurfaces([P2, PEACHY]));
  });
});

describe("a co-carer cannot keep rows after a revoke (0203)", () => {
  it("family writes are stamped to the pet's owner; a self-stamped row is refused", async () => {
    await expect(asApp(INES.profileId, (tx) =>
      tx`insert into health_food_logs (pet_id, owner_user_id, logged_at) values (${PHOEBE}, ${INES.profileId}, now())`,
    )).rejects.toThrow(/row-level security/);
    await expect(asApp(INES.profileId, (tx) =>
      tx`insert into routines (pet_id, owner_user_id, routine_type, title) values (${PHOEBE}, ${INES.profileId}, 'feeding', 'x')`,
    )).rejects.toThrow(/row-level security/);
    // Stamped to Juan it is allowed (what the routes do).
    await asApp(INES.profileId, (tx) =>
      tx`insert into health_food_logs (pet_id, owner_user_id, logged_at) values (${PHOEBE}, ${JUAN.profileId}, now())`,
    );
  });

  it("the shared care ring and streak cannot be taken over or planted", async () => {
    await raw`insert into pet_streaks (pet_id, owner_user_id) values (${PHOEBE}, ${JUAN.profileId})`;
    await expect(asApp(INES.profileId, (tx) =>
      tx`update pet_streaks set owner_user_id = ${INES.profileId} where pet_id = ${PHOEBE}`,
    )).rejects.toThrow(/row-level security/);
    // Catalina has no grant on Phoebe: she cannot plant a ring day or a streak row for it.
    await expect(asApp(CATA.profileId, (tx) =>
      tx`insert into pet_care_days (pet_id, owner_user_id, day) values (${PHOEBE}, ${CATA.profileId}, current_date)`,
    )).rejects.toThrow(/row-level security/);
    await expect(asApp(CATA.profileId, (tx) =>
      tx`insert into household_leaderboard_prefs (pet_id, owner_user_id, opted_out) values (${PHOEBE}, ${CATA.profileId}, true)`,
    )).rejects.toThrow(/row-level security/);
    // Ines still writes Phoebe's ring the way the route does (stamped to Juan).
    await asApp(INES.profileId, (tx) =>
      tx`insert into pet_care_days (pet_id, owner_user_id, day) values (${PHOEBE}, ${JUAN.profileId}, current_date)`,
    );
  });
});

describe("private account: sharing Phoebe never opens her to Ines's circle (0203)", () => {
  const phoebePostsSeenBy = (u: typeof JUAN) =>
    asApp(u.profileId, async (tx) => (await tx`select id from posts where pet_id = ${PHOEBE}`).length);

  beforeEach(async () => {
    await raw`update user_profiles set is_private = true where id = ${JUAN.profileId}`;
  });

  it("Catalina does not see Phoebe's moments; Ines does (she co-cares for Phoebe)", async () => {
    expect(await phoebePostsSeenBy(CATA)).toBe(0);
    expect(await phoebePostsSeenBy(INES)).toBe(1);
  });

  it("Ines cannot make Buddy follow Phoebe without Juan's approval, nor approve it herself", async () => {
    await expect(asApp(INES.profileId, (tx) =>
      tx`insert into pet_follows (follower_pet_id, followed_pet_id) values (${BUDDY}, ${PHOEBE})`,
    )).rejects.toThrow(/private/);

    as(INES);
    const asked = await json(await call(`/pets/${PHOEBE}/follow`, "POST", { followerPetId: BUDDY }));
    expect(asked).toMatchObject({ following: false, requested: true });
    expect(await raw`select 1 from pet_follows where followed_pet_id = ${PHOEBE}`).toHaveLength(0);
    // The request is Juan's to answer: Ines does not get it in her list and cannot accept it.
    expect((await json(await call("/follow-requests"))).requests).toEqual([]);
    const [{ id }] = await raw`select id from pet_follow_requests`;
    expect((await call(`/follow-requests/${id}`, "POST", { action: "accept" })).status).toBe(404);
    expect(await asApp(INES.profileId, (tx) => tx`select app_accept_follow_request(${id}) as r`)).toEqual([{ r: null }]);
    expect(await phoebePostsSeenBy(CATA)).toBe(0);

    // Juan approves: now Buddy follows Phoebe, which is Juan's own choice.
    as(JUAN);
    expect((await json(await call("/follow-requests"))).requests.map((r: any) => r.id)).toEqual([id]);
    expect((await call(`/follow-requests/${id}`, "POST", { action: "accept" })).status).toBe(200);
    expect(await phoebePostsSeenBy(CATA)).toBe(1);

    // Juan revokes Ines: the follow her dog got through the share ends with it.
    expect((await call(`/pet-caregivers/${PHOEBE_GRANT}`, "DELETE")).status).toBe(200);
    expect(await raw`select 1 from pet_follows where followed_pet_id = ${PHOEBE}`).toHaveLength(0);
    expect(await phoebePostsSeenBy(INES)).toBe(0);
    expect(await phoebePostsSeenBy(CATA)).toBe(0);
  });

  it("Juan's own second dog can still follow Phoebe directly", async () => {
    await raw`insert into pets (id, owner_user_id, name, handle) values (5, ${JUAN.profileId}, 'Rocky', 'juan-rocky')`;
    await asApp(JUAN.profileId, (tx) => tx`insert into pet_follows (follower_pet_id, followed_pet_id) values (5, ${PHOEBE})`);
    expect(await raw`select 1 from pet_follows where followed_pet_id = ${PHOEBE}`).toHaveLength(1);
  });
});

describe("migration 0203", () => {
  it("verify_0203 runs BEFORE the migration (the approval workflow checks first) and reports FAIL, not an error", async () => {
    await raw.unsafe(`drop trigger if exists trg_pet_caregivers_end_follows on pet_caregivers;
                      drop function if exists app_pet_caregivers_end_follows();`);
    try {
      const rows = (await raw.unsafe(readFileSync(join(MIGRATIONS_DIR, "..", "verify_0203.sql"), "utf8"))) as any[];
      expect(rows.length).toBe(6);
      expect(rows.filter((r) => r.status !== "PASS").map((r) => r.ord)).toEqual([5, 6]);
    } finally {
      await raw.unsafe(MIGRATION_0203());
    }
  });

  it("verify_0203 passes, and the migration is safe to run again", async () => {
    await raw.unsafe(MIGRATION_0203());
    const rows = (await raw.unsafe(readFileSync(join(MIGRATIONS_DIR, "..", "verify_0203.sql"), "utf8"))) as any[];
    expect(rows.length).toBe(6);
    expect(rows.filter((r) => r.status !== "PASS")).toEqual([]);
  });
});
