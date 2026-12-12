import { describe, it, expect, vi, beforeEach } from "vitest";

// /api/health/log-history — Registrar > Historial (Tats, Dec 2026: "everything that is logged, for the owner to find
// it easy and adjust it, add notes"). Read: owner or anyone the dog is shared with. Change: owner or family only.

import { GET, PATCH, DELETE, toEntry } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/petLogAccess", () => ({
  resolvePetLogOwner: vi.fn(),
  isPetIdLike: (v) => /^\d{1,10}$/.test(String(v)),
}));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/requestContext", () => ({ withRequestContext: (fn) => fn }));

const SESSION = { user: { id: 42 }, expires: "9999999999" };
const req = (method, qs, body) =>
  new Request(`http://localhost/api/health/log-history${qs}`, {
    method,
    headers: { "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const queries = () => sql.mock.calls.map(([s]) => (s || []).join(" "));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  auth.mockResolvedValue(SESSION);
  resolvePetLogOwner.mockResolvedValue({ ownerUserId: 7, isOwner: true, role: "owner" });
});

describe("GET the history", () => {
  const rows = {
    health_food_logs: [{ id: 1, logged_at: "2026-06-10T22:00:00Z", meal_type: "Cena", notes: "Dejó la mitad", owner_user_id: 7 }],
    health_walk_logs: [{ id: 2, start_time: new Date("2026-06-11T10:00:00Z"), duration_minutes: 30, notes: null, route_or_location: "casa" }],
    health_poo_logs: [{ id: 3, logged_at: "2026-06-09T10:00:00Z", shape: "soft", notes: null }],
  };
  const mockDb = (pet = [{ owner_user_id: 7 }]) =>
    sql.mockImplementation((s) => {
      const q = (s || []).join(" ");
      if (q.includes("FROM user_profiles")) return Promise.resolve([{ id: 7 }]);
      if (q.includes("FROM pets")) return Promise.resolve(pet);
      const table = Object.keys(rows).find((t) => q.includes(`FROM ${t}`));
      return Promise.resolve(table ? rows[table] : []);
    });

  it("401 when signed out", async () => {
    auth.mockResolvedValue(null);
    expect((await GET(req("GET", "?petId=5"))).status).toBe(401);
  });

  it("400 without a valid petId", async () => {
    mockDb();
    expect((await GET(req("GET", "?petId=abc"))).status).toBe(400);
  });

  it("403 for a dog the caller cannot read", async () => {
    mockDb([]);
    expect((await GET(req("GET", "?petId=5"))).status).toBe(403);
  });

  it("every log type, newest first, only the fields the app shows; meds and photos are not repeated", async () => {
    mockDb();
    const res = await GET(req("GET", "?petId=5&days=500"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.entries.map((e) => `${e.type}:${e.id}`)).toEqual(["walk:2", "food:1", "poo:3"]);
    expect(body.entries[1]).toEqual({ type: "food", id: 1, at: "2026-06-10T22:00:00Z", notes: "Dejó la mitad", data: { meal_type: "Cena" } });
    expect(body.entries[0].data).toEqual({ duration_minutes: 30 });
    expect(body.days).toBe(90); // capped
    expect(body.canEdit).toBe(true);
    expect(resolvePetLogOwner).not.toHaveBeenCalled(); // the owner is known from the pets row: no extra round trip
    expect(queries().some((q) => q.includes("health_medical_care_logs") || q.includes("health_photo_checks"))).toBe(false);
    // every log query is anchored to the dog's household
    expect(queries().filter((q) => q.includes("FROM health_")).every((q) => q.includes("owner_user_id ="))).toBe(true);
  });

  it("a caregiver reads but cannot change", async () => {
    mockDb([{ owner_user_id: 9 }]); // someone else's dog, shared with the caller (id 7)
    resolvePetLogOwner.mockResolvedValue({ error: "Pet not found or access denied", status: 403 });
    const body = await (await GET(req("GET", "?petId=5"))).json();
    expect(body.canEdit).toBe(false);
  });
});

describe("PATCH a note / DELETE an entry", () => {
  it("400 for an unknown type (never interpolated into SQL)", async () => {
    expect((await PATCH(req("PATCH", "?type=pets&id=1", { notes: "x" }))).status).toBe(400);
    expect((await DELETE(req("DELETE", "?type=__proto__&id=1"))).status).toBe(400);
    expect(sql).not.toHaveBeenCalled();
  });

  it("sets the note on a stool log", async () => {
    sql
      .mockResolvedValueOnce([{ id: 7 }])
      .mockResolvedValueOnce([{ id: 3, pet_id: 5, owner_user_id: 7 }])
      .mockResolvedValueOnce([{ id: 3, notes: "Con moco" }]);
    const res = await PATCH(req("PATCH", "?type=poo&id=3", { notes: "Con moco" }));
    expect(res.status).toBe(200);
    expect(queries()[2]).toContain("UPDATE health_poo_logs");
  });

  it("deletes a walk logged by mistake (owner or family)", async () => {
    sql
      .mockResolvedValueOnce([{ id: 7 }])
      .mockResolvedValueOnce([{ id: 2, pet_id: 5, owner_user_id: 7 }])
      .mockResolvedValueOnce([{ id: 2 }]);
    const res = await DELETE(req("DELETE", "?type=walk&id=2"));
    expect(res.status).toBe(200);
    expect(queries()[2]).toContain("DELETE FROM health_walk_logs");
    expect(resolvePetLogOwner.mock.calls[0][2]).toEqual({ logTable: "health_walk_logs" });
  });

  it("a caregiver cannot delete", async () => {
    sql.mockResolvedValueOnce([{ id: 7 }]).mockResolvedValueOnce([{ id: 2, pet_id: 5, owner_user_id: 7 }]);
    resolvePetLogOwner.mockResolvedValue({ error: "Pet not found or access denied", status: 403 });
    expect((await DELETE(req("DELETE", "?type=walk&id=2"))).status).toBe(403);
    expect(queries().some((q) => q.includes("DELETE"))).toBe(false);
  });

  it("404 for an entry of another household", async () => {
    sql.mockResolvedValueOnce([{ id: 7 }]).mockResolvedValueOnce([{ id: 2, pet_id: 5, owner_user_id: 99 }]);
    expect((await DELETE(req("DELETE", "?type=walk&id=2"))).status).toBe(404);
  });
});

describe("toEntry", () => {
  it("a weight keeps its value and unit", () => {
    expect(toEntry("weight", { id: 1, logged_at: "2026-06-01", weight: 12.5, weight_unit: "kg", notes: "" })).toEqual({
      type: "weight",
      id: 1,
      at: "2026-06-01",
      notes: null,
      data: { weight: 12.5, weight_unit: "kg" },
    });
  });
});
