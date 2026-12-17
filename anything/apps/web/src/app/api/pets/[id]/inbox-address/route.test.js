import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// A pet's forwarding address (0221): shown to whoever may add records to that dog, created on first ask, and
// replaceable — the old token stops resolving the moment a new one is issued.

import { GET, POST } from "./route";
import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));
vi.mock("@/app/api/utils/petLogAccess", () => ({ resolvePetLogOwner: vi.fn() }));
vi.mock("@/app/api/utils/rateLimit", () => ({ enforceRateLimit: vi.fn(async () => null) }));

const params = { params: { id: "3" } };
const request = (method = "GET") => new Request("http://localhost/api/pets/3/inbox-address", { method });
const statements = () => sql.mock.calls.map((c) => (Array.isArray(c[0]) ? c[0].join(" ") : String(c[0])));

const TOKEN = "abcdefghijklmnopqrstuvwxyz";

afterEach(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("EMAIL_INBOUND_SECRET", `whsec_${Buffer.from("a-test-secret-of-some-length-here").toString("base64")}`);
  vi.stubEnv("EMAIL_INBOUND_DOMAIN", "inbox.pawpi.info");
  auth.mockResolvedValue({ user: { id: "a" } });
  resolveUserId.mockResolvedValue(7);
  resolvePetLogOwner.mockResolvedValue({ ownerUserId: 7, isOwner: true });
  sql.mockResolvedValue([{ token: TOKEN, created_at: "2026-12-17T00:00:00.000Z", last_used_at: null }]);
});

describe("GET", () => {
  it("503 and available:false while receiving is not set up, so the app can simply not show it", async () => {
    vi.stubEnv("EMAIL_INBOUND_DOMAIN", "");
    const res = await GET(request(), params);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ available: false });
    expect(sql).not.toHaveBeenCalled();
  });

  it("401 unauthenticated", async () => {
    auth.mockResolvedValue(undefined);
    expect((await GET(request(), params)).status).toBe(401);
  });

  it("403 for someone who may not add records to this dog", async () => {
    resolvePetLogOwner.mockResolvedValue({ error: "Pet not found or access denied", status: 403 });
    expect((await GET(request(), params)).status).toBe(403);
  });

  it("gives the address, without asking anything first", async () => {
    const res = await GET(request(), params);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ available: true, address: `pawpi-${TOKEN}@inbox.pawpi.info` });
  });

  it("creates one on the first ask: there is only one possible answer", async () => {
    sql
      .mockResolvedValueOnce([]) // nothing live yet
      .mockResolvedValueOnce([{ token: TOKEN, created_at: "2026-12-17T00:00:00.000Z", last_used_at: null }]);
    const res = await GET(request(), params);
    expect(res.status).toBe(200);
    expect(statements().some((s) => s.includes("INSERT INTO pet_inbound_addresses"))).toBe(true);
  });

  it("belongs to the pet's owner even when a family Editor asks, so mail lands in the owner's Documents", async () => {
    resolvePetLogOwner.mockResolvedValue({ ownerUserId: 7, isOwner: false });
    resolveUserId.mockResolvedValue(42);
    sql.mockResolvedValueOnce([]).mockResolvedValueOnce([{ token: TOKEN, created_at: "x", last_used_at: null }]);
    await GET(request(), params);
    const insert = sql.mock.calls.find((c) => (Array.isArray(c[0]) ? c[0].join(" ") : "").includes("INSERT INTO pet_inbound_addresses"));
    expect(insert.slice(1)).toContain(7);
    expect(insert.slice(1)).not.toContain(42);
  });
});

describe("POST — a new address", () => {
  it("revokes the old one and issues one that is not the same", async () => {
    sql
      .mockResolvedValueOnce([]) // the revoke
      .mockResolvedValueOnce([{ token: "zyxwvutsrqponmlkjihgfedcba", created_at: "x", last_used_at: null }]);
    const res = await POST(request("POST"), params);
    expect(res.status).toBe(200);
    expect((await res.json()).address).toBe("pawpi-zyxwvutsrqponmlkjihgfedcba@inbox.pawpi.info");

    const all = statements();
    expect(all.some((s) => s.includes("SET revoked_at = now()"))).toBe(true);
    expect(all.some((s) => s.includes("INSERT INTO pet_inbound_addresses"))).toBe(true);
    // The revoke happens first: there is never a moment with two live addresses for one dog.
    expect(all.findIndex((s) => s.includes("SET revoked_at"))).toBeLessThan(
      all.findIndex((s) => s.includes("INSERT INTO pet_inbound_addresses")),
    );
  });

  it("403 for someone who may not add records to this dog", async () => {
    resolvePetLogOwner.mockResolvedValue({ error: "Pet not found or access denied", status: 403 });
    const res = await POST(request("POST"), params);
    expect(res.status).toBe(403);
    expect(statements().some((s) => s.includes("SET revoked_at"))).toBe(false);
  });
});
