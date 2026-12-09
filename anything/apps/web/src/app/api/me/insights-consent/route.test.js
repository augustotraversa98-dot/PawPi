import { describe, it, expect, vi, beforeEach } from "vitest";

// /api/me/insights-consent — "Help build anonymous pet insights" (0182). On by default; each PUT appends to the ledger.

import { GET, PUT } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolveUserId } from "@/app/api/utils/currentUser";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));
vi.mock("@/app/api/utils/requestContext", () => ({ withRequestContext: (fn) => fn }));

const SESSION = { user: { id: 42 } };
const put = (body) =>
  PUT(new Request("http://localhost/api/me/insights-consent", { method: "PUT", body: JSON.stringify(body) }));
const texts = () => sql.mock.calls.map((c) => (c[0] ?? []).join(" "));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  auth.mockResolvedValue(SESSION);
  resolveUserId.mockResolvedValue(7);
});

describe("GET /api/me/insights-consent", () => {
  it("401 when signed out", async () => {
    auth.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it("on by default when the owner never chose", async () => {
    sql.mockResolvedValueOnce([]);
    const res = await GET();
    expect(await res.json()).toEqual({ contributing: true, version: "2026-12-09" });
  });

  it("the latest choice wins, scoped to the caller", async () => {
    sql.mockResolvedValueOnce([{ opted_in: false }]);
    expect((await (await GET()).json()).contributing).toBe(false);
    expect(texts()[0]).toMatch(/ORDER BY created_at DESC, id DESC/);
    expect(sql.mock.calls[0].slice(1)).toEqual([7]);
  });

  it("still on (and no error) before migration 0182 is applied", async () => {
    sql.mockRejectedValueOnce(Object.assign(new Error("missing"), { code: "42P01" }));
    expect((await (await GET()).json()).contributing).toBe(true);
  });
});

describe("PUT /api/me/insights-consent", () => {
  it("appends the choice with the version and source", async () => {
    sql.mockResolvedValueOnce([]);
    const res = await put({ contributing: false });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ contributing: false, version: "2026-12-09" });
    expect(texts()[0]).toMatch(/INSERT INTO insights_consents/);
    expect(sql.mock.calls[0].slice(1)).toEqual([7, false, "2026-12-09", "settings"]);
  });

  it("400 for a non-boolean or an unknown source", async () => {
    expect((await put({ contributing: "no" })).status).toBe(400);
    expect((await put({ contributing: true, source: "ads" })).status).toBe(400);
    expect(sql).not.toHaveBeenCalled();
  });

  it("503 before the migration is applied, 500 on another DB error", async () => {
    sql.mockRejectedValueOnce(Object.assign(new Error("missing"), { code: "42P01" }));
    expect((await put({ contributing: true })).status).toBe(503);
    sql.mockRejectedValueOnce(new Error("boom"));
    expect((await put({ contributing: true })).status).toBe(500);
  });
});
