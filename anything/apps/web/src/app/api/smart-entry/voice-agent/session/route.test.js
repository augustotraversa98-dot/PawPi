// @vitest-environment node
// POST /api/smart-entry/voice-agent/session: off by default, gated like the other Quick add routes, and the token is
// never logged.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null, runWithTx: (_tx, fn) => fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));
vi.mock("@/app/api/utils/petLogAccess", () => ({ resolvePetLogOwner: vi.fn() }));
vi.mock("@/app/api/utils/rateLimit", () => ({ enforceRateLimit: vi.fn() }));
vi.mock("@/app/api/utils/requestContext", () => ({ withRequestContext: (fn) => fn, withSavepoint: (fn) => fn() }));

const post = (body = { petId: 3 }) =>
  new Request("http://localhost/api/smart-entry/voice-agent/session", { method: "POST", body: JSON.stringify(body) });
let upstream;
let logs;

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
  resolvePetLogOwner.mockResolvedValue({ ownerUserId: 9, isOwner: false, role: "family" });
  enforceRateLimit.mockResolvedValue(null);
  sql.mockImplementation(async () => []);
  upstream = vi.fn(async () => ({ ok: true, json: async () => ({ token: "tok_secret_value" }) }));
  vi.stubGlobal("fetch", upstream);
  logs = ["log", "info", "warn", "error"].map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /api/smart-entry/voice-agent/session", () => {
  it("hands back the websocket and a short-lived token, and logs neither", async () => {
    const res = await POST(post());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      url: "wss://api.cartesia.ai/v1/agents/websocket/agent-12345678?cartesia_version=2026-08-14",
      token: "tok_secret_value",
      expiresIn: 300,
    });
    expect(enforceRateLimit.mock.calls.map(([b]) => b)).toEqual([
      "voice_agent_session",
      "voice_agent_session_daily",
      "voice_agent_session_all_daily",
    ]);
    for (const spy of logs) for (const call of spy.mock.calls) expect(call.join(" ")).not.toContain("tok_secret_value");
  });

  it("the API key never reaches the phone", async () => {
    const body = await (await POST(post())).text();
    expect(body).not.toContain("key");
    expect(JSON.parse(upstream.mock.calls[0][1].body)).toEqual({ grants: { agent: true }, expires_in: 300 });
  });

  it.each([
    ["the voice agent is off", () => vi.stubEnv("SMART_ENTRY_VOICE_AGENT", ""), 503],
    ["no agent is set", () => vi.stubEnv("CARTESIA_AGENT_ID", ""), 503],
    ["no model id is set", () => vi.stubEnv("CARTESIA_AGENT_MODEL", ""), 503],
    ["Quick add is off", () => vi.stubEnv("SMART_ENTRY_ENABLED", ""), 404],
    ["signed out", () => auth.mockResolvedValue(null), 401],
    ["no pet access", () => resolvePetLogOwner.mockResolvedValue({ error: "Forbidden", status: 403 }), 403],
    ["not on the allowlist", () => vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "1"), 403],
    ["over the limit", () => enforceRateLimit.mockResolvedValue(Response.json({}, { status: 429 })), 429],
  ])("%s → %i and no token is minted", async (_name, arrange, status) => {
    arrange();
    expect((await POST(post())).status).toBe(status);
    expect(upstream).not.toHaveBeenCalled();
  });

  it.each([[undefined], [0], [-1], ["abc"]])("petId %s → 400 before the pet gate", async (petId) => {
    expect((await POST(post({ petId }))).status).toBe(400);
    expect(resolvePetLogOwner).not.toHaveBeenCalled();
    expect(upstream).not.toHaveBeenCalled();
  });

  it("a provider failure is a 502, so the app keeps its own conversation", async () => {
    upstream.mockResolvedValue({ ok: false, status: 402 });
    const res = await POST(post());
    expect(res.status).toBe(502);
    expect((await res.json()).code).toBe("provider");
  });
});
