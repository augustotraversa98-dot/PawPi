import { describe, it, expect, vi, beforeEach } from "vitest";

// POST /api/account/reset-password/check — the page-load "is this link still good?" probe.

import { POST } from "./route";
import sql from "@/app/api/utils/sql";
import { hashResetToken } from "@/app/api/utils/passwordResetToken";

vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null }));

const post = (body) =>
  new Request("http://localhost/api/account/reset-password/check", {
    method: "POST",
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/account/reset-password/check", () => {
  it("a live token → valid", async () => {
    sql.mockResolvedValue([{ valid: true }]);
    const res = await POST(post({ token: "tok" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "valid" });
  });

  it("an expired, used or unknown token → invalid (one answer for all three)", async () => {
    sql.mockResolvedValue([{ valid: false }]);
    expect(await (await POST(post({ token: "tok" }))).json()).toEqual({ status: "invalid" });
  });

  it("checks through the 0172 helper with the token's HASH, never the token", async () => {
    sql.mockResolvedValue([{ valid: true }]);
    await POST(post({ token: "tok" }));
    expect(sql).toHaveBeenCalledTimes(1);
    const [strings, tokenHash] = sql.mock.calls[0];
    expect(strings.join(" ")).toContain("app_check_password_reset_token");
    expect(tokenHash).toBe(hashResetToken("tok"));
  });

  it("never writes anything (the link is not burned by opening it)", async () => {
    sql.mockResolvedValue([{ valid: true }]);
    await POST(post({ token: "tok" }));
    const query = sql.mock.calls[0][0].join(" ");
    expect(/insert|update|delete|consume/i.test(query)).toBe(false);
  });

  it("no token → invalid, without touching the DB", async () => {
    const res = await POST(post({}));
    expect(await res.json()).toEqual({ status: "invalid" });
    expect(sql).not.toHaveBeenCalled();
  });

  it("a DB error (e.g. migration not applied yet) → unknown, so the page falls back to the form", async () => {
    sql.mockRejectedValue(new Error("function app_check_password_reset_token does not exist"));
    const res = await POST(post({ token: "tok" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "unknown" });
  });
});
