// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

// POST /api/providers/[id]/voice/speak — the business panel's answer, read aloud.
// Proves: any active staff is answered, 503 while no provider is set, rate limits and the role check come before the
// provider call, bad bodies are refused before any of it, the business voice is asked for, and the line is never logged.

import { POST } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { synthesize, ttsConfig } from "@/app/api/utils/smartEntry/tts";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/providerAuth", () => {
  class ProviderAuthError extends Error {
    constructor(m) {
      super(m);
      this.name = "ProviderAuthError";
      this.status = 403;
    }
  }
  return { requireProviderRole: vi.fn(), ProviderAuthError, ALL_PROVIDER_ROLES: ["owner", "admin", "staff", "vet"] };
});
vi.mock("@/app/api/utils/rateLimit", () => ({ enforceRateLimit: vi.fn() }));
vi.mock("@/app/api/utils/smartEntry/tts", async (orig) => {
  const real = await orig();
  return { ...real, ttsConfig: vi.fn(), synthesize: vi.fn() };
});

const PARAMS = { params: { id: "100" } };
const LINE = "Listo, preparé 2 cosas para que revises";
const req = (body) =>
  new Request("http://localhost/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
let logs;

beforeEach(() => {
  vi.clearAllMocks();
  logs = [];
  vi.spyOn(console, "log").mockImplementation((line) => logs.push(line));
  vi.spyOn(console, "error").mockImplementation((line) => logs.push(line));
  auth.mockResolvedValue({ user: { id: 42 } });
  sql.mockResolvedValue([{ id: 7 }]);
  requireProviderRole.mockResolvedValue({ role: "vet" });
  enforceRateLimit.mockResolvedValue(null);
  ttsConfig.mockReturnValue({ provider: "cartesia", apiKey: "k", voice: "v", businessVoice: "b" });
  synthesize.mockResolvedValue(new Uint8Array([1, 2, 3]).buffer);
});

describe("POST voice/speak", () => {
  it("reads the line aloud for any active staff, in the business voice", async () => {
    const res = await POST(req({ text: LINE, locale: "es" }), PARAMS);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("audio/mpeg");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(requireProviderRole).toHaveBeenCalledWith("100", 7, ALL_PROVIDER_ROLES);
    expect(synthesize).toHaveBeenCalledWith(expect.anything(), { text: LINE, language: "es", business: true });
  });

  it("never logs the line", async () => {
    await POST(req({ text: LINE, locale: "es" }), PARAMS);
    for (const line of logs) expect(String(line)).not.toContain("revises");
  });

  it("refuses a bad body before signing in or calling the provider", async () => {
    for (const body of [{ locale: "es" }, { text: "  ", locale: "es" }, { text: "x".repeat(241), locale: "es" }, { text: "x", locale: "fr" }]) {
      const res = await POST(req(body), PARAMS);
      expect(res.status).toBe(400);
    }
    expect(auth).not.toHaveBeenCalled();
    expect(synthesize).not.toHaveBeenCalled();
  });

  it("is dormant (503) while no provider is set", async () => {
    ttsConfig.mockReturnValue(null);
    const res = await POST(req({ text: LINE, locale: "es" }), PARAMS);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "not_configured" });
    expect(synthesize).not.toHaveBeenCalled();
  });

  it("keeps someone outside the business out, without calling the provider", async () => {
    const { ProviderAuthError } = await import("@/app/api/utils/providerAuth");
    requireProviderRole.mockRejectedValue(new ProviderAuthError("Not your business"));
    const res = await POST(req({ text: LINE, locale: "es" }), PARAMS);
    expect(res.status).toBe(403);
    expect(synthesize).not.toHaveBeenCalled();
  });

  it("stops at the rate limit before the provider", async () => {
    enforceRateLimit.mockResolvedValueOnce(new Response("slow down", { status: 429 }));
    const res = await POST(req({ text: LINE, locale: "es" }), PARAMS);
    expect(res.status).toBe(429);
    expect(synthesize).not.toHaveBeenCalled();
  });

  it("answers 502 when the provider fails, so the panel just stays silent", async () => {
    synthesize.mockRejectedValue(Object.assign(new Error("nope"), { status: 402 }));
    const res = await POST(req({ text: LINE, locale: "es" }), PARAMS);
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ code: "provider" });
  });
});
