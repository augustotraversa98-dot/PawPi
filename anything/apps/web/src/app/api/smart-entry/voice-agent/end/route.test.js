// @vitest-environment node
// POST /api/smart-entry/voice-agent/end: purges one finished call at Cartesia, gated like the other Quick add
// routes, and a provider failure is not an app-facing error — the call already happened.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "./route";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));
vi.mock("@/app/api/utils/rateLimit", () => ({ enforceRateLimit: vi.fn() }));
vi.mock("@/app/api/utils/requestContext", () => ({ withRequestContext: (fn) => fn, withSavepoint: (fn) => fn() }));

const post = (body = { callId: "call_abc123" }) =>
  new Request("http://localhost/api/smart-entry/voice-agent/end", { method: "POST", body: JSON.stringify(body) });
let upstream;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("SMART_ENTRY_ENABLED", "1");
  vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "7");
  vi.stubEnv("SMART_ENTRY_VOICE_AGENT", "1");
  vi.stubEnv("CARTESIA_API_KEY", "key");
  vi.stubEnv("CARTESIA_AGENT_ID", "agent-12345678");
  vi.stubEnv("CARTESIA_VOICE_ID_ES", "voice-es-123456");
  vi.stubEnv("CARTESIA_AGENT_MODEL", "cartesia-model-1");
  auth.mockResolvedValue({ user: { id: 11 } });
  resolveUserId.mockResolvedValue(7);
  enforceRateLimit.mockResolvedValue(null);
  upstream = vi.fn(async () => ({ ok: true }));
  vi.stubGlobal("fetch", upstream);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /api/smart-entry/voice-agent/end", () => {
  it("deletes the call at Cartesia and says so", async () => {
    const res = await POST(post());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ purged: true });
    const [url, init] = upstream.mock.calls[0];
    expect(url).toBe("https://api.cartesia.ai/agents/calls/call_abc123");
    expect(init.method).toBe("DELETE");
    expect(init.headers.authorization).toBe("Bearer key");
    expect(enforceRateLimit.mock.calls.map(([b]) => b)).toEqual([
      "voice_agent_end",
      "voice_agent_end_daily",
      "voice_agent_end_all_daily",
    ]);
  });

  it("a provider failure is still a 200 with purged: false — the call already happened", async () => {
    upstream.mockResolvedValue({ ok: false, status: 404 });
    const res = await POST(post());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ purged: false });
  });

  it.each([
    ["the voice agent is off", () => vi.stubEnv("SMART_ENTRY_VOICE_AGENT", ""), 503],
    ["Quick add is off", () => vi.stubEnv("SMART_ENTRY_ENABLED", ""), 404],
    ["signed out", () => auth.mockResolvedValue(null), 401],
    ["not on the allowlist", () => vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "1"), 403],
    ["over the limit", () => enforceRateLimit.mockResolvedValue(Response.json({}, { status: 429 })), 429],
  ])("%s → %i and nothing is deleted", async (_name, arrange, status) => {
    arrange();
    expect((await POST(post())).status).toBe(status);
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([[undefined], [""], ["short"], ["has a space"], ["x".repeat(129)]])(
    "callId %s → 400 before anything is deleted",
    async (callId) => {
      expect((await POST(post({ callId }))).status).toBe(400);
      expect(upstream).not.toHaveBeenCalled();
    },
  );
});
