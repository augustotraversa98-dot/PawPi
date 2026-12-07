// 0170 — per-user onboarding focus — proven on real Postgres through the REAL Hono router as pawpi_app, plus
// verify_0170.sql (every row PASS, and each data row can FAIL).
//
// Proves: a picked combination is saved exactly, on the caller's own row only; an owner who never answers (or an
// existing owner from before 0170) reads NULL, never an error; the CHECK rejects unknown keys / empty arrays even
// for a direct write.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { inject } from "vitest";
import type { Sql } from "postgres";
import { makeTestSql, resetDb, seedUser } from "./db";
import { MIGRATIONS_DIR } from "./migrate";

const authState = vi.hoisted(() => ({ session: null as any }));
vi.mock("@/auth", () => ({ auth: async () => authState.session }));

const A = { authUserId: 1, profileId: 1, username: "owner_a" };
const B = { authUserId: 2, profileId: 2, username: "owner_b" };

let raw: Sql;
let api: any;

const save = (focus: unknown) =>
  api.request("/user-profile/onboarding-focus", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ focus }),
  });
const focusOf = async (profileId: number) =>
  (await raw`select onboarding_focus from user_profiles where id = ${profileId}`)[0].onboarding_focus;

beforeAll(async () => {
  raw = makeTestSql();
  const url = new URL(inject("TEST_DATABASE_URL"));
  url.username = "pawpi_app";
  url.password = "pawpi_app";
  process.env.DATABASE_URL = url.toString();
  process.env.DATABASE_SSL = "disable";
  ({ api } = (await import("../../__create/route-builder")) as any);
});
afterAll(async () => {
  await raw.end();
});
beforeEach(async () => {
  await seedUser(raw, A);
  await seedUser(raw, B);
  authState.session = { user: { id: A.authUserId } };
});
afterEach(async () => {
  await resetDb(raw);
  authState.session = null;
});

describe("0170 — onboarding focus", () => {
  it("an owner who never answered (existing owner / skipped step) reads NULL", async () => {
    expect(await focusOf(A.profileId)).toBeNull();
    expect(await focusOf(B.profileId)).toBeNull();
  });

  it.each([
    [["health"]],
    [["tracking", "health"]],
    [["social", "training"]],
    [["health", "tracking", "social", "training"]],
  ])("saves exactly %j on the caller's own row", async (picked) => {
    const res = await save(picked);
    expect(res.status).toBe(200);
    const order = ["health", "tracking", "social", "training"];
    const expected = order.filter((k) => picked.includes(k));
    expect(await focusOf(A.profileId)).toEqual(expected);
    expect(await focusOf(B.profileId)).toBeNull(); // nobody else's row is touched
  });

  it("an empty / unknown-only choice writes nothing", async () => {
    expect((await save([])).status).toBe(400);
    expect((await save(["bogus"])).status).toBe(400);
    expect(await focusOf(A.profileId)).toBeNull();
  });

  it("signed out → 401, nothing written", async () => {
    authState.session = null;
    expect((await save(["health"])).status).toBe(401);
    expect(await focusOf(A.profileId)).toBeNull();
  });

  it("the CHECK refuses unknown keys and empty arrays on a direct write", async () => {
    await expect(raw`update user_profiles set onboarding_focus = array['bogus'] where id = ${A.profileId}`).rejects.toThrow();
    await expect(raw`update user_profiles set onboarding_focus = '{}'::text[] where id = ${A.profileId}`).rejects.toThrow();
  });
});

const verifySql = readFileSync(join(MIGRATIONS_DIR, "..", "verify_0170.sql"), "utf8");
type Row = { ord: number; check_name: string; detail: string; status: string };
async function run(setup: string[]): Promise<Row[]> {
  const ROLLBACK = new Error("rollback");
  let rows: Row[] = [];
  await raw
    .begin(async (tx) => {
      for (const stmt of setup) await tx.unsafe(stmt);
      rows = await tx.unsafe<Row[]>(verifySql);
      throw ROLLBACK;
    })
    .catch((e) => {
      if (e !== ROLLBACK) throw e;
    });
  return rows;
}
const status = (rows: Row[], ord: number) => rows.find((r) => r.ord === ord)?.status;

describe("verify_0170.sql", () => {
  it("every row reads PASS", async () => {
    const rows = await run([]);
    expect(rows).toHaveLength(7);
    const failing = rows.filter((r) => r.status !== "PASS").map((r) => `${r.ord} ${r.check_name} -> ${r.detail}`);
    expect(failing, `rows not PASS:\n${failing.join("\n")}`).toEqual([]);
  });

  it("rows 1-4 FAIL (not error) when 0170 is not applied", async () => {
    const rows = await run(["alter table user_profiles drop column onboarding_focus cascade"]);
    for (const ord of [1, 2, 3, 4]) expect(status(rows, ord)).toBe("FAIL");
  });

  it("row 4 FAILs on a stored value outside the option set", async () => {
    const rows = await run([
      "alter table user_profiles drop constraint user_profiles_onboarding_focus_check",
      "insert into auth_users (id, email) values (99, 'v@example.test') on conflict do nothing",
      "insert into user_profiles (id, auth_user_id, username, onboarding_focus) values (99, 99, 'verify_row4', array['bogus'])",
    ]);
    expect(status(rows, 4)).toBe("FAIL");
  });

  it("row 2 FAILs when a default is set", async () => {
    const rows = await run(["alter table user_profiles alter column onboarding_focus set default array['health']"]);
    expect(status(rows, 2)).toBe("FAIL");
  });

  it("row 5 FAILs if RLS were switched on for the identity table", async () => {
    const rows = await run(["alter table user_profiles enable row level security"]);
    expect(status(rows, 5)).toBe("FAIL");
  });
});
