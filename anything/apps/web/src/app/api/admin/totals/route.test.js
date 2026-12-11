import { describe, it, expect, vi, beforeEach } from "vitest";
import { GET } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolveUserId } from "@/app/api/utils/currentUser";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));

const SESSION = { user: { id: 42 } };
const get = (qs = "") => new Request(`http://localhost/api/admin/totals${qs}`);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  resolveUserId.mockResolvedValue(7);
});

describe("GET /api/admin/totals", () => {
  it("401 / 403", async () => {
    auth.mockResolvedValue(undefined);
    expect((await GET(get())).status).toBe(401);
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: false }]);
    expect((await GET(get())).status).toBe(403);
  });

  it("before 0195: unavailable, not a 500", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: true }]).mockResolvedValueOnce([{ ready: false }]);
    expect(await (await GET(get())).json()).toEqual({ unavailable: true });
  });

  it("answers numbers only, and clamps days to 1-90", async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([{ is_admin: true }])
      .mockResolvedValueOnce([{ ready: true }])
      .mockResolvedValueOnce([{ ready: true }])
      .mockResolvedValueOnce([{ accounts_total: "99", pets_total: "55", posts_total: "54", businesses_total: "5", secret: "x" }])
      .mockResolvedValueOnce([{ day: "2026-12-10", new_accounts: "3", new_pets: "1", new_posts: null, new_bookings: "0" }]);
    const body = await (await GET(get("?days=500"))).json();
    expect(body.days).toBe(90);
    expect(body.totals.accounts_total).toBe(99);
    expect(body.totals.bookings_total).toBe(0);
    expect(body.totals).not.toHaveProperty("secret");
    expect(body.daily).toEqual([{ day: "2026-12-10", new_accounts: 3, new_pets: 1, new_posts: 0, new_bookings: 0 }]);
    expect(sql.mock.calls[4].slice(1)).toEqual([90]);
  });

  it("a database error is a 500 with no detail", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: true }]).mockRejectedValueOnce(new Error("boom"));
    const res = await GET(get());
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Failed to load the totals" });
  });
});
