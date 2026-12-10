import { describe, it, expect, vi, beforeEach } from "vitest";

// PATCH /api/health/food-logs?id= and /api/health/walk-logs?id= — add, edit or clear the note on a meal or walk already
// logged (Health > Today "Done today": "a comment on the dinner, or on a walk"). Owner or family only; a caregiver appends.
// sql calls: 1 = profile lookup, 2 = load the log, (gate mocked), 3 = the UPDATE.

import { PATCH as PATCH_FOOD } from "./route";
import { PATCH as PATCH_WALK } from "../walk-logs/route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/petLogAccess", () => ({ resolvePetLogOwner: vi.fn(), policyExists: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => {
  const fn = vi.fn();
  fn.json = vi.fn((value) => ({ __jsonb: value }));
  return { default: fn };
});

const SESSION = { user: { id: 42 }, expires: "9999999999" };
const PROFILE_ROW = { id: 7 };
const MEAL = { id: 300, pet_id: 55, owner_user_id: 7 };

const req = (path, id, body) =>
  new Request(`http://localhost/api/health/${path}${id == null ? "" : `?id=${id}`}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const lastText = () => (sql.mock.calls[sql.mock.calls.length - 1]?.[0] ?? []).join(" ");
const lastValues = () => sql.mock.calls[sql.mock.calls.length - 1]?.slice(1) ?? [];

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  auth.mockResolvedValue(SESSION);
  resolvePetLogOwner.mockResolvedValue({ ownerUserId: 7, isOwner: true, role: "owner" });
});

describe("PATCH a meal note", () => {
  it("401 when signed out, nothing read", async () => {
    auth.mockResolvedValue(null);
    expect((await PATCH_FOOD(req("food-logs", 300, { notes: "x" }))).status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it("400 without an id", async () => {
    sql.mockResolvedValueOnce([PROFILE_ROW]);
    expect((await PATCH_FOOD(req("food-logs", null, { notes: "x" }))).status).toBe(400);
  });

  it("400 when notes is not text", async () => {
    sql.mockResolvedValueOnce([PROFILE_ROW]);
    expect((await PATCH_FOOD(req("food-logs", 300, { notes: 5 }))).status).toBe(400);
  });

  it("saves the trimmed note on the meal, nothing else", async () => {
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([MEAL]).mockResolvedValueOnce([{ ...MEAL, notes: "Dejó la mitad" }]);
    const res = await PATCH_FOOD(req("food-logs", 300, { notes: "  Dejó la mitad  " }));
    expect(res.status).toBe(200);
    expect(lastText()).toContain("UPDATE health_food_logs");
    expect(lastText()).not.toContain("DELETE");
    expect(lastValues()).toEqual(["Dejó la mitad", 300, 7]);
    expect((await res.json()).log.notes).toBe("Dejó la mitad");
  });

  it("an empty note clears it (Eliminar): the meal stays", async () => {
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([MEAL]).mockResolvedValueOnce([{ ...MEAL, notes: null }]);
    const res = await PATCH_FOOD(req("food-logs", 300, { notes: "   " }));
    expect(res.status).toBe(200);
    expect(lastText()).toContain("UPDATE health_food_logs");
    expect(lastValues()[0]).toBeNull();
  });

  it("404 for a log that does not exist", async () => {
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([]);
    expect((await PATCH_FOOD(req("food-logs", 999, { notes: "x" }))).status).toBe(404);
  });

  it("a caregiver (or a stranger) is refused by the owner/family gate, nothing written", async () => {
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([MEAL]);
    resolvePetLogOwner.mockResolvedValue({ error: "Forbidden", status: 403 });
    expect((await PATCH_FOOD(req("food-logs", 300, { notes: "x" }))).status).toBe(403);
    expect(sql).toHaveBeenCalledTimes(2);
    // the caregiver path is not opened for an edit
    expect(resolvePetLogOwner.mock.calls[0][2]).toEqual({ logTable: "health_food_logs" });
  });

  it("404 when the log belongs to another household", async () => {
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([{ ...MEAL, owner_user_id: 99 }]);
    expect((await PATCH_FOOD(req("food-logs", 300, { notes: "x" }))).status).toBe(404);
    expect(sql).toHaveBeenCalledTimes(2);
  });

  it("400 for a note over 2000 characters", async () => {
    sql.mockResolvedValueOnce([PROFILE_ROW]);
    expect((await PATCH_FOOD(req("food-logs", 300, { notes: "a".repeat(2001) }))).status).toBe(400);
  });
});

describe("PATCH a walk note", () => {
  it("saves the note on the walk", async () => {
    const WALK = { id: 77, pet_id: 55, owner_user_id: 7 };
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([WALK]).mockResolvedValueOnce([{ ...WALK, notes: "Tiró mucho" }]);
    const res = await PATCH_WALK(req("walk-logs", 77, { notes: "Tiró mucho" }));
    expect(res.status).toBe(200);
    expect(lastText()).toContain("UPDATE health_walk_logs");
    expect(lastValues()).toEqual(["Tiró mucho", 77, 7]);
    expect(resolvePetLogOwner.mock.calls[0][2]).toEqual({ logTable: "health_walk_logs" });
  });
});
