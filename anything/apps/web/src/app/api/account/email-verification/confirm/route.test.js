import { describe, it, expect, vi, beforeEach } from "vitest";

// POST /api/account/email-verification/confirm — checks the 6-digit code (migration 0197).

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null, runWithTx: (_tx, fn) => fn() }));
vi.mock("@/app/api/utils/rateLimit", () => ({ enforceRateLimit: vi.fn() }));

import { POST } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { hashVerificationCode } from "@/app/api/utils/emailVerification";

const post = (body) =>
  new Request("http://localhost/api/account/email-verification/confirm", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  vi.clearAllMocks();
  auth.mockResolvedValue({ user: { id: 42 } });
  enforceRateLimit.mockResolvedValue(null);
  sql.mockResolvedValue([{ result: "verified" }]);
});

describe("POST /api/account/email-verification/confirm", () => {
  it("401 when signed out", async () => {
    auth.mockResolvedValue(null);
    expect((await POST(post({ code: "123456" }))).status).toBe(401);
  });

  it("a right code confirms, and only its hash is sent to the database", async () => {
    const res = await POST(post({ code: "12 34 56" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ verified: true });
    const args = sql.mock.calls[0].slice(1);
    expect(args).toEqual([42, hashVerificationCode(42, "123456")]);
    expect(enforceRateLimit).toHaveBeenCalledWith("email_verify_confirm", expect.anything(), { subject: "auth:42" });
  });

  it("a short or missing code is wrong_code without a guess spent", async () => {
    for (const code of ["12345", "", undefined, { a: 1 }]) {
      const res = await POST(post({ code }));
      expect(res.status).toBe(400);
      expect((await res.json()).code).toBe("wrong_code");
    }
    expect(sql).not.toHaveBeenCalled();
    expect(enforceRateLimit).not.toHaveBeenCalled();
  });

  it("wrong and expired map to their codes", async () => {
    sql.mockResolvedValue([{ result: "wrong" }]);
    expect((await (await POST(post({ code: "000000" }))).json()).code).toBe("wrong_code");
    sql.mockResolvedValue([{ result: "expired" }]);
    expect((await (await POST(post({ code: "000000" }))).json()).code).toBe("code_expired");
  });

  it("rate limited: returns the 429 without checking", async () => {
    enforceRateLimit.mockResolvedValue(new Response("{}", { status: 429 }));
    expect((await POST(post({ code: "123456" }))).status).toBe(429);
    expect(sql).not.toHaveBeenCalled();
  });
});
