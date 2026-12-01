import { describe, it, expect, vi, beforeEach } from "vitest";

// GET /api/admin/provider-claims — the business-requests queue behind the admin console. Admin-only.

import { GET } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolveUserId } from "@/app/api/utils/currentUser";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));

const SESSION = { user: { id: 42 }, expires: "9999999999" };
const get = (qs = "") => new Request(`http://localhost/api/admin/provider-claims${qs}`);

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  resolveUserId.mockResolvedValue(7);
});

describe("GET /api/admin/provider-claims", () => {
  it("anonymous → 401, no query run", async () => {
    auth.mockResolvedValue(undefined);
    expect((await GET(get())).status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it("a signed-in user with no profile → 403", async () => {
    auth.mockResolvedValue(SESSION);
    resolveUserId.mockResolvedValue(null);
    expect((await GET(get())).status).toBe(403);
    expect(sql).not.toHaveBeenCalled();
  });

  it("a non-admin → 403 with no claim data", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: false }]);
    const res = await GET(get());
    expect(res.status).toBe(403);
    expect(Object.keys(await res.json())).toEqual(["error"]);
    expect(sql).toHaveBeenCalledTimes(1); // only the admin check, never the claims query
  });

  it("an admin gets the queue, pending by default, with the admin's note split out of the evidence", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: true }]);
    sql.mockResolvedValueOnce([{ id: 1, provider_name: "Clínica Sur", claimant_username: "ana" }]);
    const res = await GET(get());
    expect(res.status).toBe(200);
    expect((await res.json()).claims).toHaveLength(1);
    const query = sql.mock.calls[1][0].join(" ");
    expect(query).toContain("provider_claims");
    expect(query).toContain("decision_note");
    expect(sql.mock.calls[1][1]).toBe("pending");
  });

  it("?status=all lifts the status filter", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ is_admin: true }]);
    sql.mockResolvedValueOnce([]);
    await GET(get("?status=all"));
    expect(sql.mock.calls[1][1]).toBeNull();
  });
});
