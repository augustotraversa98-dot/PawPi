import { describe, it, expect, vi, beforeEach } from "vitest";
import { GET } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolveUserId } from "@/app/api/utils/currentUser";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  resolveUserId.mockResolvedValue(7);
  auth.mockResolvedValue({ user: { id: 42 } });
});

describe("GET /api/admin/overview", () => {
  it("403 for a non-admin", async () => {
    sql.mockResolvedValueOnce([{ is_admin: false }]);
    expect((await GET(new Request("http://localhost/api/admin/overview"))).status).toBe(403);
  });

  it("before 0167: unavailable", async () => {
    sql.mockResolvedValueOnce([{ is_admin: true }]).mockResolvedValueOnce([{ ready: false }]);
    expect(await (await GET(new Request("http://localhost/api/admin/overview"))).json()).toEqual({ unavailable: true });
  });

  it("numbers only (strings from Postgres become numbers; missing ones are 0)", async () => {
    sql
      .mockResolvedValueOnce([{ is_admin: true }])
      .mockResolvedValueOnce([{ ready: true }])
      .mockResolvedValueOnce([{ new_users_24h: "2", open_reports: 5, oldest_open_report_at: "2026-12-03T00:00:00Z" }]);
    const body = await (await GET(new Request("http://localhost/api/admin/overview"))).json();
    expect(body.counts.new_users_24h).toBe(2);
    expect(body.counts.open_reports).toBe(5);
    expect(body.counts.posts_total).toBe(0);
    expect(body.oldest_open_report_at).toBe("2026-12-03T00:00:00Z");
  });
});
