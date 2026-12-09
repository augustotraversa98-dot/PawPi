import { describe, it, expect, vi, beforeEach } from "vitest";

import { GET } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolveUserId } from "@/app/api/utils/currentUser";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));

const SESSION = { user: { id: 42 }, expires: "9999999999" };
const get = (qs = "") => new Request(`http://localhost/api/admin/audit-log${qs}`);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  resolveUserId.mockResolvedValue(7);
});

describe("GET /api/admin/audit-log", () => {
  it("anonymous → 401, non-admin → 403", async () => {
    auth.mockResolvedValue(undefined);
    expect((await GET(get())).status).toBe(401);
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: false }]);
    expect((await GET(get())).status).toBe(403);
  });

  it("before 0166 is applied: an empty page flagged unavailable, not a 500", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: true }]).mockResolvedValueOnce([{ ready: false }]);
    const res = await GET(get());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ entries: [], next_before: null, unavailable: true });
  });

  it("returns a page and the cursor for the next one", async () => {
    auth.mockResolvedValue(SESSION);
    const row = (id) => ({
      id: String(id),
      created_at: "2026-12-03T00:00:00Z",
      action: "report_remove",
      target_type: "report",
      target_id: String(id + 100),
      metadata: { ban: false },
      actor_user_id: 7,
      actor_username: "admin",
    });
    sql
      .mockResolvedValueOnce([{ is_admin: true }])
      .mockResolvedValueOnce([{ ready: true }])
      .mockResolvedValueOnce([row(9), row(8), row(7)]);
    const res = await GET(get("?limit=2&action=report_remove&actor=@Admin"));
    const body = await res.json();
    expect(body.entries.map((e) => e.id)).toEqual([9, 8]);
    expect(body.entries[0]).toEqual({
      id: 9,
      created_at: "2026-12-03T00:00:00Z",
      action: "report_remove",
      target_type: "report",
      target_id: 109,
      metadata: { ban: false },
      actor: { id: 7, username: "admin" },
    });
    expect(body.next_before).toBe(8);
    // the filters reach the query as bound values, never as SQL text
    const values = sql.mock.calls[2].slice(1);
    expect(values).toContain("report_remove");
    expect(values).toContain("admin");
    expect(values).toContain(3);
  });

  it("ignores an unknown action and caps the page size", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: true }]).mockResolvedValueOnce([{ ready: true }]).mockResolvedValueOnce([]);
    await GET(get("?action=drop_table&limit=5000"));
    const values = sql.mock.calls[2].slice(1);
    expect(values).not.toContain("drop_table");
    expect(values).toContain(101);
  });
});
