// Care Ring speed budget — GET /api/pets/:id/care-ring is one of the slowest app reads in production (health sweep
// 2026-12-09: p95 ~3.6 s), and its cost is the number of sequential round trips to a database in another region
// (~130-170 ms each). This counts the real WIRE flights through test/integration/delayProxy.ts on real Postgres as
// pawpi_app, so a change that re-serialises the ring's statements fails CI.
//
// What made it cheaper (and what this pins):
//   • the owner check and the owner's timezone/today are one query (was two);
//   • persisting the day, advancing the streak and reading the streak are queued together on the savepoint, and the
//     persisted rest_day comes back from the upsert's RETURNING (was a separate SELECT) — one wait instead of 3-4.
// Behaviour (segments, persistence, streak, rest day) is proven unchanged by care-ring / care-streak / shared-ring.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi, inject } from "vitest";
import type { Sql } from "postgres";
import { makeTestSql, resetDb, seedOwnerWithPet } from "./db";
import { startDelayProxy, type DelayProxy } from "./delayProxy";

const authState = vi.hoisted(() => ({ session: null as any }));
vi.mock("@/auth", () => ({ auth: async () => authState.session }));

const OWNER = { authUserId: 301, profileId: 9301, username: "ringrt", petId: 9351, petName: "Rex" };
const DAY = "2026-08-13";
const NOON = `${DAY} 12:00:00+00`;

let raw: Sql;
let api: any;
let appSql: any;
let proxy: DelayProxy;

const ring = () => api.request(`/pets/${OWNER.petId}/care-ring?day=${DAY}`);

/** Wire flights of one GET, after a warm-up request so connection setup is not counted. */
async function flightsOfOneRing() {
  expect((await ring()).status).toBe(200);
  await proxy.idle();
  proxy.reset();
  const res = await ring();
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
  authState.session = { user: { id: OWNER.authUserId } };
});

const OPEN_BUDGET = 14;
const CLOSED_BUDGET = 21;

describe("care ring round-trip budget (wire flights, real Postgres)", () => {
  // Measured with this change: open ring 14 flights, closed ring 21 (before: 18 and 26, then 22 once the pack and
  // household streak advances were queued together on one savepoint instead of two). Budgets are those numbers, so
  // any statement that goes back to being awaited on its own fails here.
  it("an open ring (nothing logged) stays within its flight budget", async () => {
    const { status, body, flights } = await flightsOfOneRing();
    expect(status).toBe(200);
    expect(body).toMatchObject({ ring_closed: false, persisted: true, rest_day: false });
    expect(flights).toBeLessThanOrEqual(OPEN_BUDGET);
  });

  it("a closed ring (advances the streak) stays within its flight budget and still returns the streak", async () => {
    await raw`insert into health_walk_logs (pet_id, owner_user_id, start_time) values (${OWNER.petId}, ${OWNER.profileId}, ${NOON})`;
    await raw`insert into posts (user_id, pet_id, is_daily_update, post_date) values (${OWNER.profileId}, ${OWNER.petId}, true, ${DAY})`;
    await raw`insert into health_food_logs (pet_id, owner_user_id, logged_at) values (${OWNER.petId}, ${OWNER.profileId}, ${NOON})`;
    const { status, body, flights } = await flightsOfOneRing();
    expect(status).toBe(200);
    expect(body).toMatchObject({ ring_closed: true, persisted: true });
    expect(body.streak?.current_count).toBe(1); // the queued read sees the advance that was queued before it
    expect(flights).toBeLessThanOrEqual(CLOSED_BUDGET);
  });

  it("a rest day set earlier still reads back through the upsert's RETURNING", async () => {
    await ring(); // creates today's pet_care_days row
    await raw`update pet_care_days set rest_day = true where pet_id = ${OWNER.petId} and day = ${DAY}`;
    const body = await (await ring()).json();
    expect(body.rest_day).toBe(true);
  });
});

