import { it, expect, vi, beforeEach } from "vitest";

// GET /api/health/medical-care-logs?routineId=&itemId= — one routine care item's full dose history (doses + notes)
// for the medical record (Medicación y cuidados → a routine med → its history). Without them, GET is unchanged.

import { GET } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/requestContext", () => ({ withRequestContext: (fn) => fn }));
vi.mock("@/app/api/utils/loggedBy", () => ({ withLoggedByNames: async (rows) => rows }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));

const calls = [];
beforeEach(() => {
  calls.length = 0;
  auth.mockResolvedValue({ user: { id: 42 } });
  sql.mockImplementation((strings, ...values) => {
    const text = (strings || []).join("?");
    calls.push({ text, values });
    if (text.includes("FROM user_profiles")) return Promise.resolve([{ id: 7 }]);
    if (text.includes("FROM health_medical_care_logs")) return Promise.resolve([{ id: 1, status: "given" }]);
    return { __fragment: text, values };
  });
});

const get = (qs) => GET(new Request(`http://localhost/api/health/medical-care-logs?${qs}`));

it("filters to one routine item when routineId + itemId are given", async () => {
  const res = await get("petId=5&routineId=16&itemId=mc_1_abc&limit=1000");
  expect(res.status).toBe(200);
  const frag = calls.find((c) => c.text.includes("medical_care_item_id"));
  expect(frag).toBeTruthy();
  expect(frag.text).toContain("routine_id = ?");
  expect(frag.values).toEqual([16, "mc_1_abc"]);
  const main = calls.find((c) => c.text.includes("FROM health_medical_care_logs"));
  expect(main.values.some((v) => v?.__fragment === frag.text)).toBe(true);
});

it("adds no item filter without routineId (the Today read is unchanged)", async () => {
  await get("petId=5&limit=200");
  expect(calls.some((c) => c.text.includes("medical_care_item_id"))).toBe(false);
  expect(calls.some((c) => /routine_id = \?/.test(c.text))).toBe(false);
});

it("items=1 answers one row per routine item ever dosed (a deleted routine's course stays in the record)", async () => {
  const res = await get("petId=5&items=1");
  expect(res.status).toBe(200);
  const main = calls.find((c) => c.text.includes("FROM health_medical_care_logs"));
  expect(main.text).toContain("GROUP BY routine_id, medical_care_item_id");
  expect(main.text).toContain("MIN(given_at)");
  expect(main.text).toContain("app_user_has_pet_access");
  expect(main.values).toContain("follow_up");
  expect(main.text).not.toContain("deleted_at");
  const body = await res.json();
  expect(Array.isArray(body.items)).toBe(true);
});
