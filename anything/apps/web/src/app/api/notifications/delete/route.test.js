import { describe, it, expect, vi, beforeEach } from "vitest";

// POST /api/notifications/delete — the bell's swipe-left delete.
// auth() + sql mocked; resolveUserId runs for real (sql call #1 = profile lookup).

import { POST } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));

const SESSION = { user: { id: 42 }, expires: "9999999999" };
const PROFILE_ROW = { id: 7 };
const deleteReq = (body) =>
  new Request("http://localhost/api/notifications/delete", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/notifications/delete", () => {
  it("401 when unauthenticated", async () => {
    auth.mockResolvedValue(null);
    expect((await POST(deleteReq({ ids: [1] }))).status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it("400 when no valid ids are given (never a delete-everything)", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]);
    const res = await POST(deleteReq({ all: true, ids: ["1", -2, 1.5] }));
    expect(res.status).toBe(400);
    expect(sql).toHaveBeenCalledTimes(1); // only the profile lookup
  });

  it("deletes only the caller's own rows, by id", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([{ id: 9 }]);
    const res = await POST(deleteReq({ ids: [9, 9, 10] }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, deleted: 1 });
    const [strings, ...values] = sql.mock.calls[1];
    const text = strings.join(" ");
    expect(text).toContain("DELETE FROM notifications");
    expect(text).toContain("recipient_user_id =");
    expect(text).toContain("id = ANY(");
    expect(values).toContain(7);
    expect(values).toContainEqual([9, 10]); // de-duplicated
  });

  it("500 (no details) when the database fails", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockRejectedValueOnce(new Error("boom"));
    const res = await POST(deleteReq({ ids: [3] }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Failed to delete notifications" });
  });
});
