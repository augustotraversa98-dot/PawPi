// Unit E9 — Comparative health insight — proven through the REAL Hono router (api.request) on real
// Postgres as pawpi_app.
//
// Proves: with one user, personal-history insights render (more-than-last / best-month / gentle nudge);
// a BELOW-median pet NEVER receives a cohort comparison (falls back to personal/nudge); a cohort win
// only fires above median + at/above min cohort; the disclaimer is always present.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { inject } from "vitest";
import postgres from "postgres";
import type { Sql } from "postgres";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MIGRATIONS_DIR, makeTestSql, resetDb, seedOwnerWithPet } from "./db";

const authState = vi.hoisted(() => ({ session: null as any }));
vi.mock("@/auth", () => ({ auth: async () => authState.session }));

const A = { authUserId: 1, profileId: 1, username: "owner", petId: 1, petName: "Rex" };
// A pool of same-breed, same-age peers to build a dense cohort.
const PEERS = Array.from({ length: 6 }, (_, i) => ({
  authUserId: 10 + i, profileId: 10 + i, username: `peer${i}`, petId: 10 + i, petName: `Peer${i}`,
}));

let raw: Sql;
let api: any;

const sessionFor = (authUserId: number) => ({ user: { id: authUserId } });
function apiReq(path: string, method = "GET") {
  return api.request(path, { method });
}
const insightOf = (petId: number, min = 5) => apiReq(`/pets/${petId}/activity-insight?min=${min}`);

// weeks ago → a timestamp in the middle of that owner-tz week. The week is taken in the owner's timezone
// (Buenos Aires by default, like the route), not UTC: between Monday 00:00 and 03:00 UTC the two differ.
async function seedWalk(pet: number, owner: number, weeksAgo: number) {
  await raw`insert into health_walk_logs (pet_id, owner_user_id, start_time)
            values (${pet}, ${owner}, ((date_trunc('week', now() AT TIME ZONE 'America/Buenos_Aires') - make_interval(weeks => ${weeksAgo})) + interval '3 days 12 hours') AT TIME ZONE 'America/Buenos_Aires')`;
}

beforeAll(async () => {
  raw = makeTestSql();
  const url = new URL(inject("TEST_DATABASE_URL"));
  url.username = "pawpi_app";
  url.password = "pawpi_app";
  process.env.DATABASE_URL = url.toString();
  process.env.DATABASE_SSL = "disable";
  ({ api } = (await import("../../__create/route-builder")) as any);
  // Other files re-apply older migrations (0156 redefines app_activity_cohort) on the shared cluster; assert this
  // file's final state first.
  await raw.unsafe(readFileSync(join(MIGRATIONS_DIR, "0186_activity_cohort_no_temp_table.sql"), "utf8"));
});
afterAll(async () => { await raw.end(); });
afterEach(async () => { await resetDb(raw); authState.session = null; });

beforeEach(async () => {
  await seedOwnerWithPet(raw, A);
  authState.session = sessionFor(A.authUserId);
});

describe("E9 — personal history (single user)", () => {
  it("more walks than last week → a positive 'more than last' insight, with a disclaimer", async () => {
    // 3 weeks ago was the busiest (5 walks) so this week is NOT the month's best — but it still beats
    // last week, so the insight is the positive "more than last week".
    for (let i = 0; i < 5; i++) await seedWalk(A.petId, A.profileId, 3);
    await seedWalk(A.petId, A.profileId, 1); // 1 walk last week
    await seedWalk(A.petId, A.profileId, 0); // 2 walks this week
    await seedWalk(A.petId, A.profileId, 0);
    const b = await (await insightOf(A.petId)).json();
    expect(b.kind).toBe("more_than_last");
    expect(b.disclaimer).toBe(true);
    expect(b.this_week_walks).toBe(2);
  });

  it("no walks this week → a gentle forward nudge (never negative)", async () => {
    const b = await (await insightOf(A.petId)).json();
    expect(b.kind).toBe("gentle_nudge");
    expect(b.disclaimer).toBe(true);
  });
});

describe("E9 — cohort gate never renders a negative comparison", () => {
  it("a BELOW-median pet gets personal/nudge, NEVER a cohort comparison", async () => {
    // A is a Labrador age 3 with ZERO walks; peers are very active Labs age 3.
    await raw`update pets set breed = 'Labrador', age_years = 3 where id = ${A.petId}`;
    for (const p of PEERS) {
      await seedOwnerWithPet(raw, p);
      await raw`update pets set breed = 'Labrador', age_years = 3 where id = ${p.petId}`;
      await seedWalk(p.petId, p.profileId, 0);
      await seedWalk(p.petId, p.profileId, 0);
      await seedWalk(p.petId, p.profileId, 0);
    }
    authState.session = sessionFor(A.authUserId);
    const b = await (await insightOf(A.petId, 5)).json();
    expect(b.kind).not.toBe("cohort_top"); // below median → never a cohort comparison
    expect(["gentle_nudge", "keep_going", "more_than_last", "best_month"]).toContain(b.kind);
  });

  it("an ABOVE-median pet in a dense cohort gets the positive cohort win", async () => {
    await raw`update pets set breed = 'Labrador', age_years = 3 where id = ${A.petId}`;
    // A is very active; peers barely walk → A is above median.
    for (let i = 0; i < 5; i++) await seedWalk(A.petId, A.profileId, 0);
    for (const p of PEERS) {
      await seedOwnerWithPet(raw, p);
      await raw`update pets set breed = 'Labrador', age_years = 3 where id = ${p.petId}`;
    }
    authState.session = sessionFor(A.authUserId);
    const b = await (await insightOf(A.petId, 5)).json();
    expect(b.kind).toBe("cohort_top");
    expect(b.params.breed).toBe("Labrador");
    expect(b.disclaimer).toBe(true);
  });
});

// Sweep 2026-12-10: production logged 42P01 'relation "_cohort_walks" does not exist' from inside
// app_activity_cohort on pooled connections, and the route swallows 42P01 as "not migrated", so the cohort
// comparison silently vanished. 0186 computes the cohort in one statement with no temporary table.
describe("app_activity_cohort — no temp table, stable on one reused connection (0186)", () => {
  it("the function body creates no temporary table", async () => {
    const [fn] = await raw`select prosrc from pg_proc
                           where pronamespace = 'public'::regnamespace and proname = 'app_activity_cohort'`;
    expect(fn.prosrc).not.toMatch(/temporary table/i);
    expect(fn.prosrc).not.toMatch(/_cohort_walks/);
  });

  it("repeated calls on one pawpi_app connection (sparse, dense, in savepoints) give the right numbers", async () => {
    await raw`update pets set breed = 'Beagle', age_years = 3 where id = ${A.petId}`;
    for (let i = 0; i < 3; i++) await seedWalk(A.petId, A.profileId, 0); // A: 3 walks this week
    const url = new URL(inject("TEST_DATABASE_URL"));
    url.username = "pawpi_app";
    url.password = "pawpi_app";
    const app = postgres(url.toString(), { max: 1, onnotice: () => {} });
    const call = () => app.begin(async (tx: any) => {
      await tx`savepoint s1`;
      const [row] = await tx`select * from app_activity_cohort(${A.petId}, ${A.profileId},
        (date_trunc('week', now() AT TIME ZONE 'America/Buenos_Aires'))::date, 2)`;
      await tx`release savepoint s1`;
      return row;
    });
    try {
      // Alone in the cohort → sparse branch.
      expect(await call()).toMatchObject({ cohort_size: 1, above_median: false, percentile: 0, breed_label: "Beagle" });
      // Peers with 0, 1, 5 and 6 walks → A (3) is above 2 of 4 others.
      const walks = [0, 1, 5, 6];
      for (const [i, n] of walks.entries()) {
        const p = PEERS[i];
        await seedOwnerWithPet(raw, p);
        await raw`update pets set breed = 'beagle', age_years = 3 where id = ${p.petId}`;
        for (let k = 0; k < n; k++) await seedWalk(p.petId, p.profileId, 0);
      }
      for (let round = 0; round < 3; round++) {
        expect(await call()).toMatchObject({ cohort_size: 5, above_median: true, percentile: 50, breed_label: "Beagle" });
      }
      // A peer leaves the age band → still correct on the same connection.
      await raw`update pets set age_years = 9 where id = ${PEERS[3].petId}`;
      expect(await call()).toMatchObject({ cohort_size: 4, above_median: true, percentile: 67 });
    } finally {
      await app.end();
    }
  });
});

// Production stores the pinned path as "public, pg_temp" (with a space); verify_0186 read FAIL on that after a
// correct apply. Both spellings must read PASS.
describe("verify_0186.sql", () => {
  const verify = () => readFileSync(join(MIGRATIONS_DIR, "..", "verify_0186.sql"), "utf8");
  const statuses = async () => (await raw.unsafe(verify())).map((r: any) => r.status);

  it("reads all PASS after 0186, whichever way the search_path is spelled", async () => {
    expect(await statuses()).toEqual(["PASS", "PASS", "PASS"]);
    await raw.unsafe(`alter function app_activity_cohort(integer, integer, date, integer) set search_path = 'public, pg_temp'`);
    try {
      expect(await statuses()).toEqual(["PASS", "PASS", "PASS"]);
    } finally {
      await raw.unsafe(`alter function app_activity_cohort(integer, integer, date, integer) set search_path = public, pg_temp`);
    }
  });
});
