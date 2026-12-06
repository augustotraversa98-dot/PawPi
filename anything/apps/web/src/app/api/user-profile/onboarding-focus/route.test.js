import { describe, it, expect, vi, beforeEach } from "vitest";

// PUT /api/user-profile/onboarding-focus (0170): saves exactly the picked focus keys on the caller's own profile row,
// refuses an empty / unknown-only choice, and degrades cleanly before the migration is applied.

import { PUT, normalizeFocus } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));

const SESSION = { user: { id: 42 }, expires: "9999999999" };
const put = (body) =>
  new Request("http://localhost/api/user-profile/onboarding-focus", { method: "PUT", body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("normalizeFocus", () => {
  it("keeps only known keys, once each, in a fixed order", () => {
    expect(normalizeFocus(["training", "health", "HEALTH", "bogus", 3, null])).toEqual(["health", "training"]);
    expect(normalizeFocus("health")).toEqual([]);
    expect(normalizeFocus(undefined)).toEqual([]);
  });
});

describe("PUT /api/user-profile/onboarding-focus", () => {
  it("anonymous → 401, nothing written", async () => {
    auth.mockResolvedValue(undefined);
    expect((await PUT(put({ focus: ["health"] }))).status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it("saves exactly the picked combination on the caller's own row", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ onboarding_focus: ["tracking", "social"] }]);
    const res = await PUT(put({ focus: ["social", "tracking"] }));
    expect(res.status).toBe(200);
    expect((await res.json()).onboarding_focus).toEqual(["tracking", "social"]);
    const [strings, ...values] = sql.mock.calls[0];
    expect(strings.join("?")).toContain("WHERE auth_user_id =");
    expect(values).toContainEqual(["tracking", "social"]);
    expect(values).toContain(42);
  });

  it("an empty or unknown-only choice is refused, nothing written", async () => {
    auth.mockResolvedValue(SESSION);
    expect((await PUT(put({ focus: [] }))).status).toBe(400);
    expect((await PUT(put({ focus: ["bogus"] }))).status).toBe(400);
    expect((await PUT(put({}))).status).toBe(400);
    expect(sql).not.toHaveBeenCalled();
  });

  it("no profile row → 404", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([]);
    expect((await PUT(put({ focus: ["health"] }))).status).toBe(404);
  });

  it("before 0170 is applied → 200 and nothing saved", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockRejectedValueOnce(Object.assign(new Error("column does not exist"), { code: "42703" }));
    const res = await PUT(put({ focus: ["health"] }));
    expect(res.status).toBe(200);
    expect((await res.json()).onboarding_focus).toBeNull();
  });

  it("any other failure → 500 with a plain message", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockRejectedValueOnce(new Error("boom"));
    const res = await PUT(put({ focus: ["health"] }));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("Failed to save focus");
  });
});
