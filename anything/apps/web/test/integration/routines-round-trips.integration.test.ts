// Routines list speed budget — GET /api/routines is one of the slowest app reads in production (health sweep
// 2026-12-09: p50 ~1 s, p95 ~2.4 s), and its cost is the number of sequential round trips to a database in another
// region (~130-170 ms each). This counts the real WIRE flights through test/integration/delayProxy.ts on real Postgres
// as pawpi_app, so a change that re-serialises the route's statements fails CI.
//
// What made it cheaper (and what this pins):
//   • the caller's profile id comes from withRequestContext (resolveUserId), not a second user_profiles lookup;
//   • with ?petId the pet access check and the routines read are queued together (one wait instead of two).
// Behaviour is pinned here too: owner and family/caregiver grantees read the pet's routines, a stranger gets 403
// and sees nothing, deleted routines stay hidden, and a caller with no profile still gets 404.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, inject } from "vitest";
import type { Sql } from "postgres";
import { makeTestSql, resetDb, seedOwnerWithPet, seedPetCaregiver, seedRoutineRow, seedUser } from "./db";
import { startDelayProxy, type DelayProxy } from "./delayProxy";

const authState = vi.hoisted(() => ({ session: null as any }));
vi.mock("@/auth", () => ({ auth: async () => authState.session }));

const OWNER = { authUserId: 311, profileId: 9311, username: "routinert", petId: 9361, petName: "Rex" };
const CARER = { authUserId: 312, profileId: 9312, username: "routinecarer" };
const STRANGER = { authUserId: 313, profileId: 9313, username: "routinestranger" };

let raw: Sql;
let api: any;
let appSql: any;
let proxy: DelayProxy;

const as = (u: { authUserId: number }) => {
  authState.session = { user: { id: u.authUserId } };
};
const list = (query = "") => api.request(`/routines${query}`);

/** Wire flights of one GET, after a warm-up request so connection setup is not counted. */
async function flightsOf(query: string) {
  expect((await list(query)).status).toBe(200);
  await proxy.idle();
  proxy.reset();
  const res = await list(query);
  const body = await res.json();
  await proxy.idle();
  return { status: res.status, body, flights: proxy.flights() };
}

beforeAll(async () => {
  raw = makeTestSql();
  const direct = new URL(inject("TEST_DATABASE_URL"));
  proxy = await startDelayProxy(Number(direct.port), 5);
  const url = new URL(inject("TEST_DATABASE_URL"));
  url.username = "pawpi_app";
  url.password = "pawpi_app";
  url.hostname = "127.0.0.1";
  url.port = String(proxy.port);
  process.env.DATABASE_URL = url.toString();
  process.env.DATABASE_SSL = "disable";
  ({ api } = (await import("../../__create/route-builder")) as any);
  appSql = ((await import("@/app/api/utils/sql")) as any).default;
});

afterAll(async () => {
  await appSql?.end?.();
  await proxy.close();
  await resetDb(raw);
  await raw.end();
});

beforeEach(async () => {
  await resetDb(raw);
  await seedOwnerWithPet(raw, OWNER);
  await seedUser(raw, CARER);
  await seedUser(raw, STRANGER);
  await seedRoutineRow(raw, { id: 9401, petId: OWNER.petId, ownerUserId: OWNER.profileId });
  await seedRoutineRow(raw, { id: 9402, petId: OWNER.petId, ownerUserId: OWNER.profileId, routineType: "walk" });
  await seedRoutineRow(raw, { id: 9403, petId: OWNER.petId, ownerUserId: OWNER.profileId });
  await raw`update routines set deleted_at = now() where id = 9403`;
  as(OWNER);
});

// Measured with this change on real Postgres through the proxy: one statement per list (plus BEGIN/COMMIT and the
// identity stamp). Before: an extra user_profiles lookup, and with ?petId the pet check and the read awaited in series.
const ALL_BUDGET = 8;
const PET_BUDGET = 8;

describe("routines list round-trip budget (wire flights, real Postgres)", () => {
  it("the owner's full list stays within its flight budget", async () => {
    const { status, body, flights } = await flightsOf("");
    expect(status).toBe(200);
    expect(body.routines.map((r: any) => r.id).sort()).toEqual([9401, 9402]);
    expect(flights).toBeLessThanOrEqual(ALL_BUDGET);
  });

  it("one pet's list stays within its flight budget", async () => {
    const { status, body, flights } = await flightsOf(`?petId=${OWNER.petId}`);
    expect(status).toBe(200);
    expect(body.routines.map((r: any) => r.id).sort()).toEqual([9401, 9402]);
    expect(flights).toBeLessThanOrEqual(PET_BUDGET);
  });
});

describe("routines list access is unchanged", () => {
  it("a caregiver grantee reads the pet's routines (anchored to the owner)", async () => {
    await seedPetCaregiver(raw, {
      id: 1,
      petId: OWNER.petId,
      ownerUserId: OWNER.profileId,
      granteeUserId: CARER.profileId,
      role: "caregiver",
    });
    as(CARER);
    const res = await list(`?petId=${OWNER.petId}`);
    expect(res.status).toBe(200);
    expect((await res.json()).routines.map((r: any) => r.id).sort()).toEqual([9401, 9402]);
  });

  it("a stranger gets 403 for someone else's pet, and an empty list of their own", async () => {
    as(STRANGER);
    const denied = await list(`?petId=${OWNER.petId}`);
    expect(denied.status).toBe(403);
    expect(await denied.json()).not.toHaveProperty("routines");
    const own = await list("");
    expect(own.status).toBe(200);
    expect((await own.json()).routines).toEqual([]);
  });

  it("a signed-in caller with no profile still gets 404", async () => {
    as({ authUserId: 399 });
    expect((await list("")).status).toBe(404);
  });
});
