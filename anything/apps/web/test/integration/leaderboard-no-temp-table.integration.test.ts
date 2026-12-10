// 0187 — app_leaderboard builds its cohort in one statement (no temp table), on real Postgres.
//
// Proves the rewrite keeps 0098's behaviour: the breed cohort and the friends cohort (me + accepted friends), the
// density gate (fewer than p_min_cohort → nothing, the caller falls back), the limit, a foreign pet → nothing, and that
// it can be called twice in ONE transaction (the route asks for a flavor, then the friends fallback) without a
// "relation does not exist" / "already exists" error.

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Sql } from "postgres";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MIGRATIONS_DIR, makeTestSql, resetDb, seedOwnerWithPet } from "./db";

let raw: Sql;

const owners = Array.from({ length: 4 }, (_, i) => ({
  authUserId: 100 + i, profileId: 100 + i, username: `lb${i}`, petId: 100 + i, petName: `Lb${i}`,
}));

beforeAll(async () => {
  raw = makeTestSql();
  // Other files may re-apply 0098 on the shared cluster; assert this file's final state first.
  await raw.unsafe(readFileSync(join(MIGRATIONS_DIR, "0187_leaderboard_no_temp_table.sql"), "utf8"));
});
afterAll(async () => { await raw.end(); });
afterEach(async () => { await resetDb(raw); });

async function seed() {
  for (const o of owners) await seedOwnerWithPet(raw, o);
  // Three Beagles, one Poodle.
  await raw`update pets set breed = 'Beagle' where id in (100, 101, 102)`;
  await raw`update pets set breed = 'Poodle' where id = 103`;
}

const board = (sql: Sql, pet: number, owner: number, flavor: string, min = 1, limit = 30) =>
  sql`select * from app_leaderboard(${pet}, ${owner}, ${flavor}, current_date, ${min}, ${limit})`;

describe("0187 app_leaderboard without a temp table", () => {
  it("has no temp table in its body", async () => {
    const [fn] = await raw`select prosrc from pg_proc where proname = 'app_leaderboard'`;
    expect(fn.prosrc).not.toMatch(/temporary table|drop table/i);
  });

  it("breed cohort: same breed only, me flagged, ranked", async () => {
    await seed();
    const rows = await board(raw, 100, 100, "breed");
    expect(rows.map((r: any) => r.pet_id).sort()).toEqual([100, 101, 102]);
    expect(rows.filter((r: any) => r.is_me).map((r: any) => r.pet_id)).toEqual([100]);
    expect(rows.every((r: any) => r.rank >= 1)).toBe(true);
  });

  it("density gate: a cohort smaller than p_min_cohort returns nothing", async () => {
    await seed();
    expect(await board(raw, 100, 100, "breed", 4)).toHaveLength(0);
    expect(await board(raw, 100, 100, "breed", 3)).toHaveLength(3);
  });

  it("limit caps the board", async () => {
    await seed();
    expect(await board(raw, 100, 100, "breed", 1, 2)).toHaveLength(2);
  });

  it("friends cohort: me plus accepted friends only", async () => {
    await seed();
    await raw`insert into pet_friendships (requester_user_id, receiver_user_id, requester_pet_id, receiver_pet_id, status) values (100, 103, 100, 103, 'accepted')`;
    await raw`insert into pet_friendships (requester_user_id, receiver_user_id, requester_pet_id, receiver_pet_id, status) values (101, 100, 101, 100, 'pending')`;
    const rows = await board(raw, 100, 100, "friends");
    expect(rows.map((r: any) => r.pet_id).sort()).toEqual([100, 103]);
  });

  it("someone else's pet, an unknown flavor, or no breed → nothing", async () => {
    await seed();
    expect(await board(raw, 100, 101, "breed")).toHaveLength(0);
    expect(await board(raw, 100, 100, "galaxy")).toHaveLength(0);
    await raw`update pets set breed = null where id = 100`;
    expect(await board(raw, 100, 100, "breed")).toHaveLength(0);
  });

  it("can be called twice in one transaction (flavor, then the friends fallback)", async () => {
    await seed();
    await raw.begin(async (tx) => {
      expect(await board(tx as unknown as Sql, 100, 100, "breed")).toHaveLength(3);
      expect(await board(tx as unknown as Sql, 100, 100, "friends")).toHaveLength(1);
      expect(await board(tx as unknown as Sql, 100, 100, "breed")).toHaveLength(3);
    });
  });
});
