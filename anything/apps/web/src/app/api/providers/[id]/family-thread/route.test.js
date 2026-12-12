import { describe, it, expect, vi, beforeEach } from "vitest";

// POST /api/providers/[id]/family-thread. auth() and `sql` are mocked; resolveUserId and requireProviderRole run for
// real against the mocked sql. Call order: 1) profile, 2) membership, 3) relationship, 4) existing thread, 5) INSERT.
import { POST } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));

const SESSION = { user: { id: 42 }, expires: "9999999999" };
const PARAMS = { params: { id: "100" } };
const req = (body) =>
  new Request("http://localhost/api/providers/100/family-thread", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const arrange = (...rest) => {
  auth.mockResolvedValue(SESSION);
  sql.mockResolvedValueOnce([{ id: 7, auth_user_id: 42 }]).mockResolvedValueOnce([{ id: 1, role: "vet", status: "active" }]);
  for (const r of rest) sql.mockResolvedValueOnce(r);
};
const text = (i) => (sql.mock.calls[i]?.[0] ?? []).join(" ");

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/providers/[id]/family-thread", () => {
  it("401 without a session", async () => {
    auth.mockResolvedValue(null);
    expect((await POST(req({ ownerUserId: 5 }), PARAMS)).status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it("400 without a family id, before any SQL", async () => {
    auth.mockResolvedValue(SESSION);
    expect((await POST(req({}), PARAMS)).status).toBe(400);
    expect(sql).not.toHaveBeenCalled();
  });

  it("403 for someone who is not staff", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ id: 7, auth_user_id: 42 }]).mockResolvedValueOnce([]);
    expect((await POST(req({ ownerUserId: 5 }), PARAMS)).status).toBe(403);
  });

  it("404 for a family with no booking or shared record here (no cold messages)", async () => {
    arrange([]);
    const res = await POST(req({ ownerUserId: 5 }), PARAMS);
    expect(res.status).toBe(404);
    expect(text(2)).toMatch(/vet_appointments/);
    expect(text(2)).toMatch(/care_access_grants/);
    expect(sql.mock.calls.some((c) => (c[0] ?? []).join(" ").includes("INSERT"))).toBe(false);
  });

  it("reuses the latest conversation with that family", async () => {
    arrange([{ ok: 1 }], [{ id: 41, owner_user_id: 5, provider_id: 100, booking_id: 9 }]);
    const res = await POST(req({ ownerUserId: 5 }), PARAMS);
    expect(res.status).toBe(200);
    expect((await res.json()).thread.id).toBe(41);
    expect(sql).toHaveBeenCalledTimes(4);
  });

  it("starts a general conversation when there is none", async () => {
    arrange([{ ok: 1 }], [], [{ id: 77, owner_user_id: 5, provider_id: 100, booking_id: null }]);
    const res = await POST(req({ ownerUserId: 5 }), PARAMS);
    expect(res.status).toBe(201);
    expect((await res.json()).thread.id).toBe(77);
    expect(text(4)).toMatch(/INSERT INTO message_threads/);
    expect(sql.mock.calls[4].slice(1)).toEqual([5, 100]);
  });
});
