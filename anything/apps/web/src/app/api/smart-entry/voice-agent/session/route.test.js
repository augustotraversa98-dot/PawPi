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
  auth.mockResolvedValue({ user: { id: 11, name: "Pedro" } });
  resolveUserId.mockResolvedValue(7);
  resolvePetLogOwner.mockResolvedValue({ ownerUserId: 9, isOwner: false, role: "family" });
  enforceRateLimit.mockResolvedValue(null);
  sql.mockImplementation(async () => [{ name: "Mango" }]);
  upstream = vi.fn(async () => ({
    ok: true,
    json: async () => ({ token: "tok_secret_value", url: "wss://example/ws", call_id: "call_abc123" }),
  }));
  vi.stubGlobal("fetch", upstream);
  logs = ["log", "info", "warn", "error"].map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /api/smart-entry/voice-agent/session", () => {
  it("hands back the websocket, the token and the call id, and logs none of them", async () => {
    const res = await POST(post());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      url: "wss://example/ws",
      token: "tok_secret_value",
      callId: "call_abc123",
    });
    expect(enforceRateLimit.mock.calls.map(([b]) => b)).toEqual([
      "voice_agent_session",
      "voice_agent_session_daily",
      "voice_agent_session_all_daily",
    ]);
    for (const spy of logs) for (const call of spy.mock.calls) expect(call.join(" ")).not.toContain("tok_secret_value");
  });

  it("the API key never reaches the phone, and the session carries the owner's and pet's first names", async () => {
    const body = await (await POST(post())).text();
    expect(body).not.toContain("key");
    const [url, init] = upstream.mock.calls[0];
    expect(url).toBe("https://api.cartesia.ai/v1/agents/websocket/agent-12345678/sessions");
    expect(init.headers.authorization).toBe("Bearer key");
    expect(JSON.parse(init.body)).toEqual({ dynamic_variables: { ownerName: "Pedro", petName: "Mango" } });
  });

  it("reads only the pet's name, never the rest of the record", async () => {
    await POST(post());
    const [query] = sql.mock.calls[0];
    expect(query.join("?")).toContain("SELECT name FROM pets");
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
