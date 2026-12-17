import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// A pet's forwarding address (0221): shown to whoever may add records to that dog, created on first ask, and
// replaceable — the old token stops resolving the moment a new one is issued.

import { GET, POST, PATCH } from "./route";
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
const request = (method = "GET", body) =>
  new Request("http://localhost/api/pets/3/inbox-address", {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  });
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

  it("creates NOTHING: looking at the medical history must not mint an address nobody asked for", async () => {
    sql.mockResolvedValue([]); // nothing live yet
    const res = await GET(request(), params);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ available: true, address: null });
    // Auto-creating here would start an expiry clock on an address the owner never wanted, and leave a live inbound
    // address on every pet anyone had ever opened.
    expect(statements().some((s) => s.includes("INSERT INTO pet_inbound_addresses"))).toBe(false);
  });

  it("belongs to the pet's owner even when a family Editor asks, so mail lands in the owner's Documents", async () => {
    resolvePetLogOwner.mockResolvedValue({ ownerUserId: 7, isOwner: false });
    resolveUserId.mockResolvedValue(42);
    sql.mockResolvedValueOnce([]).mockResolvedValueOnce([{ token: TOKEN, created_at: "x", last_used_at: null }]);
    await POST(request("POST"), params);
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

// ── How long it lasts (0224) ────────────────────────────────────────────────
// The address is an onboarding tool, so it expires. The care is in NOT losing records to that: changing the lifetime
// must not change the address a clinic already has, and an address issued before 0224 keeps working forever.

describe("expiry", () => {
  it("a new address gets 30 days unless the owner says otherwise", async () => {
    sql.mockResolvedValueOnce([]).mockResolvedValueOnce([{ token: TOKEN, created_at: "x", expires_at: "y" }]);
    const res = await POST(request("POST"), params);

    expect(await res.json()).toMatchObject({ expires_at: "y" });
    const insert = sql.mock.calls.find((c) => (Array.isArray(c[0]) ? c[0].join(" ") : "").includes("INSERT INTO pet_inbound_addresses"));
    expect(insert.slice(1)).toContain(30);
  });

  it("an address issued before 0224 has no expiry, and is left that way", async () => {
    sql.mockResolvedValue([{ token: TOKEN, created_at: "x", last_used_at: null, expires_at: null }]);
    const res = await GET(request(), params);

    expect(await res.json()).toMatchObject({ available: true, expires_at: null });
    // Nothing was written: an owner who already gave their vet this address does not lose it to a deploy.
    expect(statements().some((s) => s.includes("UPDATE pet_inbound_addresses"))).toBe(false);
  });

  it("a replacement address takes the lifetime the owner picked", async () => {
    sql.mockResolvedValueOnce([]).mockResolvedValueOnce([{ token: TOKEN, created_at: "x", expires_at: "y" }]);
    await POST(request("POST", { days: 7 }), params);

    const insert = sql.mock.calls.find((c) => (Array.isArray(c[0]) ? c[0].join(" ") : "").includes("INSERT INTO pet_inbound_addresses"));
    expect(insert.slice(1)).toContain(7);
  });

  it("PATCH changes when it expires and leaves the address alone", async () => {
    sql.mockResolvedValue([{ token: TOKEN, created_at: "x", last_used_at: null, expires_at: "later" }]);
    const res = await PATCH(request("PATCH", { days: 90 }), params);

    expect(res.status).toBe(200);
    // Same address: the clinic that already has it keeps working.
    expect((await res.json()).address).toBe(`pawpi-${TOKEN}@inbox.pawpi.info`);
    const all = statements();
    expect(all.some((s) => s.includes("SET expires_at = now()"))).toBe(true);
    expect(all.some((s) => s.includes("SET revoked_at"))).toBe(false);
    expect(all.some((s) => s.includes("INSERT INTO pet_inbound_addresses"))).toBe(false);
    expect(sql.mock.calls[0].slice(1)).toContain(90);
  });

  it("PATCH refuses a lifetime that is not one of the three", async () => {
    const res = await PATCH(request("PATCH", { days: 3650 }), params);
    expect(res.status).toBe(400);
    expect(statements().some((s) => s.includes("SET expires_at"))).toBe(false);
  });

  it("PATCH says so when there is no address yet, instead of quietly making one", async () => {
    sql.mockResolvedValue([]);
    const res = await PATCH(request("PATCH", { days: 30 }), params);
    expect(res.status).toBe(404);
  });

  it("PATCH is for whoever may add records to this dog, nobody else", async () => {
    resolvePetLogOwner.mockResolvedValue({ error: "Pet not found or access denied", status: 403 });
    const res = await PATCH(request("PATCH", { days: 30 }), params);
    expect(res.status).toBe(403);
    expect(statements().some((s) => s.includes("SET expires_at"))).toBe(false);
  });
});
