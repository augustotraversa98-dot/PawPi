// @vitest-environment node
// POST /api/smart-entry/stream/usage: the length of a live take lands on the anonymous AssemblyAI meter, clamped.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "./route";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { recordVoiceUsage } from "@/app/api/utils/smartEntry/usage";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null, runWithTx: (_tx, fn) => fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));
vi.mock("@/app/api/utils/rateLimit", () => ({ enforceRateLimit: vi.fn() }));
vi.mock("@/app/api/utils/smartEntry/usage", () => ({ recordVoiceUsage: vi.fn() }));

const post = (body) => new Request("http://localhost/api/smart-entry/stream/usage", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("SMART_ENTRY_ENABLED", "1");
  vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "7");
  vi.spyOn(console, "error").mockImplementation(() => {});
  auth.mockResolvedValue({ user: { id: 11 } });
  resolveUserId.mockResolvedValue(7);
  enforceRateLimit.mockResolvedValue(null);
  recordVoiceUsage.mockResolvedValue(true);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/smart-entry/stream/usage", () => {
  it("counts a live take on the AssemblyAI meter", async () => {
    const res = await POST(post({ seconds: 12.5, ok: true }));
    expect(res.status).toBe(204);
    expect(recordVoiceUsage).toHaveBeenCalledWith({ provider: "assemblyai", ok: true, seconds: 12.5 });
    expect(enforceRateLimit.mock.calls[0][0]).toBe("smart_entry_stream_usage");
  });

  it("clamps the length to the session cap and treats junk as zero", async () => {
    await POST(post({ seconds: 99999, ok: true }));
    expect(recordVoiceUsage).toHaveBeenLastCalledWith({ provider: "assemblyai", ok: true, seconds: 90 });
    await POST(post({ seconds: "lots", ok: "yes" }));
    expect(recordVoiceUsage).toHaveBeenLastCalledWith({ provider: "assemblyai", ok: false, seconds: 0 });
  });

  it("refuses signed-out, not-allowed and limited callers without counting", async () => {
    auth.mockResolvedValueOnce(null);
    expect((await POST(post({ seconds: 5, ok: true }))).status).toBe(401);
    resolveUserId.mockResolvedValueOnce(99);
    expect((await POST(post({ seconds: 5, ok: true }))).status).toBe(403);
    enforceRateLimit.mockResolvedValueOnce(Response.json({}, { status: 429 }));
    expect((await POST(post({ seconds: 5, ok: true }))).status).toBe(429);
    expect(recordVoiceUsage).not.toHaveBeenCalled();
  });
});
