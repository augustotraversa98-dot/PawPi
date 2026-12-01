import { describe, it, expect, vi, beforeEach } from "vitest";

// POST /api/admin/provider-claims/[id]/decision — approve or reject one claim, with an optional note. Admin-only.

import { POST } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolveUserId } from "@/app/api/utils/currentUser";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));

const SESSION = { user: { id: 42 }, expires: "9999999999" };
const post = (body, id = "5") =>
  POST(
    new Request(`http://localhost/api/admin/provider-claims/${id}/decision`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: { id } },
  );
const text = (call) => call[0].join(" ");

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  resolveUserId.mockResolvedValue(7);
});

describe("POST /api/admin/provider-claims/[id]/decision — access", () => {
  it("anonymous → 401", async () => {
    auth.mockResolvedValue(undefined);
    expect((await post({ decision: "approve" })).status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it("a non-admin → 403 and nothing is written", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValue([{ is_admin: false }]);
    expect((await post({ decision: "approve" })).status).toBe(403);
    expect((await post({ decision: "reject" })).status).toBe(403);
    expect(sql).toHaveBeenCalledTimes(2); // the admin check each time, nothing else
  });

  it("a bad id → 400, a bad decision → 400", async () => {
    auth.mockResolvedValue(SESSION);
    expect((await post({ decision: "approve" }, "abc")).status).toBe(400);
    sql.mockResolvedValueOnce([{ is_admin: true }]);
    expect((await post({ decision: "maybe" })).status).toBe(400);
  });

  it("an unknown claim → 404, a decided claim → 409", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: true }]).mockResolvedValueOnce([]);
    expect((await post({ decision: "approve" })).status).toBe(404);
    sql
      .mockResolvedValueOnce([{ is_admin: true }])
      .mockResolvedValueOnce([{ id: 5, status: "approved", provider_id: 1 }]);
    expect((await post({ decision: "reject" })).status).toBe(409);
  });
});

describe("POST /api/admin/provider-claims/[id]/decision — the optional note", () => {
  const pending = () =>
    sql
      .mockResolvedValueOnce([{ is_admin: true }])
      .mockResolvedValueOnce([{ id: 5, status: "pending", provider_id: 1 }]);

  it("reject stores the note as evidence.decision_note and leaves the claimant's own note alone", async () => {
    auth.mockResolvedValue(SESSION);
    pending();
    sql.mockResolvedValueOnce([{ id: 5, status: "rejected" }]);
    const res = await post({ decision: "reject", note: "  Cannot verify  " });
    expect(res.status).toBe(200);
    const update = sql.mock.calls[2];
    expect(text(update)).toContain("decision_note");
    expect(text(update)).not.toMatch(/\bnote\s*=\s*COALESCE/i);
    expect(update.slice(1)).toContain("Cannot verify");
  });

  it("approve runs the ownership transfer and then stores the note", async () => {
    auth.mockResolvedValue(SESSION);
    pending();
    sql.mockResolvedValueOnce([]); // app_claim_provider
    sql.mockResolvedValueOnce([]); // the note
    sql.mockResolvedValueOnce([{ id: 5, status: "approved" }]);
    const res = await post({ decision: "approve", note: "Verified by phone" });
    expect(res.status).toBe(200);
    expect(text(sql.mock.calls[2])).toContain("app_claim_provider");
    expect(text(sql.mock.calls[3])).toContain("decision_note");
    expect(sql.mock.calls[3].slice(1)).toContain("Verified by phone");
  });

  it("approve with no note writes no note", async () => {
    auth.mockResolvedValue(SESSION);
    pending();
    sql.mockResolvedValueOnce([]);
    sql.mockResolvedValueOnce([{ id: 5, status: "approved" }]);
    expect((await post({ decision: "approve" })).status).toBe(200);
    expect(sql.mock.calls.map(text).some((t) => t.includes("decision_note"))).toBe(false);
  });
});
