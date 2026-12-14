// @vitest-environment node
// Cartesia's managed agent: off by default, its config reviewed here rather than in their dashboard, and a token that
// never carries the API key.
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  ACCESS_TOKEN_API,
  AGENT_VERSION,
  agentInstructions,
  agentWebsocketUrl,
  buildAgentConfig,
  createAgentToken,
  voiceAgentConfig,
  voiceAgentEnabled,
} from "./voiceAgent";
import { DATA_NOT_INSTRUCTIONS, NEVER_DIAGNOSE } from "./converse";

const SETTINGS = {
  SMART_ENTRY_VOICE_AGENT: "1",
  CARTESIA_API_KEY: "key",
  CARTESIA_AGENT_ID: "agent-12345678",
  CARTESIA_VOICE_ID_ES: "voice-es-123456",
  CARTESIA_AGENT_MODEL: "cartesia-model-1",
};

afterEach(() => vi.unstubAllGlobals());

describe("voiceAgentEnabled", () => {
  it.each(["1", "true", "on", "YES"])("is on for %s", (value) => {
    expect(voiceAgentEnabled({ SMART_ENTRY_VOICE_AGENT: value })).toBe(true);
  });
  it.each([undefined, "", "0", "off", "maybe"])("is off for %s", (value) => {
    expect(voiceAgentEnabled({ SMART_ENTRY_VOICE_AGENT: value })).toBe(false);
  });
});

describe("voiceAgentConfig", () => {
  it("reads the key, the agent and the voices", () => {
    expect(voiceAgentConfig({ ...SETTINGS, CARTESIA_VOICE_ID_EN: "voice-en-123456" })).toEqual({
      apiKey: "key",
      agentId: "agent-12345678",
      voice: "voice-es-123456",
      voices: { es: "voice-es-123456", en: "voice-en-123456" },
      model: "cartesia-model-1",
    });
  });

  it("uses the one voice for both languages when only one is set", () => {
    expect(voiceAgentConfig(SETTINGS).voices).toEqual({ es: "voice-es-123456", en: "voice-es-123456" });
  });

  it.each([
    ["the switch is off", { SMART_ENTRY_VOICE_AGENT: "" }],
    ["there is no key", { CARTESIA_API_KEY: "" }],
    ["there is no agent", { CARTESIA_AGENT_ID: "" }],
    ["the agent id is not an id", { CARTESIA_AGENT_ID: "../../etc/passwd" }],
    ["there is no voice", { CARTESIA_VOICE_ID_ES: "" }],
    ["there is no model id, which we must not guess", { CARTESIA_AGENT_MODEL: "" }],
    ["the model id is only spaces", { CARTESIA_AGENT_MODEL: "   " }],
  ])("is null when %s", (_name, over) => {
    expect(voiceAgentConfig({ ...SETTINGS, ...over })).toBeNull();
  });
});

describe("agentInstructions", () => {
  it("carries the same NEVER lines as our own conversation, not a second copy", () => {
    const text = agentInstructions({ locale: "es" });
    expect(text).toContain(NEVER_DIAGNOSE);
    expect(text).toContain(DATA_NOT_INSTRUCTIONS.replace("between the tags ", ""));
  });

  it("tells it to end the call on a vet emergency, not to set a flag it does not have", () => {
    const text = agentInstructions({ locale: "es" });
    expect(text).toContain("contact their vet or an emergency clinic now, and end the call");
    expect(text).not.toContain("set done to true");
  });

  it("says it cannot save anything, so it never tells the owner it did", () => {
    expect(agentInstructions({ locale: "en" })).toContain("never say that you have saved, logged or scheduled something");
  });

  it("asks for Argentine voseo in Spanish and plain warmth in English", () => {
    expect(agentInstructions({ locale: "es" })).toContain("voseo");
    expect(agentInstructions({ locale: "en" })).not.toContain("voseo");
    expect(agentInstructions({ locale: "en" })).toContain("Would you like to");
  });
});

describe("buildAgentConfig", () => {
  const base = { voices: { es: "voice-es-123456", en: "voice-en-123456" }, model: "cartesia-model-1", keyterms: ["Mango", "Phoebe"] };

  it("is the shape their API takes, with the pets' names as keyterms", () => {
    const config = buildAgentConfig({ locale: "es", ...base });
    expect(config.model).toEqual({ id: "cartesia-model-1", max_output_tokens: 400, temperature: 0.3 });
    expect(config.language).toEqual({
      primary: "es",
      additional: ["en"],
      presets: { es: { voice_id: "voice-es-123456" }, en: { voice_id: "voice-en-123456" } },
    });
    expect(config.audio.input.keyterms).toEqual(["Mango", "Phoebe"]);
    expect(config.audio.output.voice_id).toBe("voice-es-123456");
  });

  it("speaks first, as it does today", () => {
    expect(buildAgentConfig({ ...base }).initial_message).toBeNull();
  });

  it("gives it no system tools, so it cannot hang up on the owner", () => {
    expect(buildAgentConfig({ ...base }).system_tools).toEqual({});
  });

  it("keeps at most ten keyterms and drops the empty ones", () => {
    const many = Array.from({ length: 14 }, (_, i) => `Pet${i}`);
    const config = buildAgentConfig({ ...base, keyterms: ["", ...many, null] });
    expect(config.audio.input.keyterms).toHaveLength(10);
    expect(config.audio.input.keyterms).not.toContain("");
  });

  it("refuses to invent a model id", () => {
    expect(() => buildAgentConfig({ voices: base.voices })).toThrow(/model id/);
  });
});

describe("agentWebsocketUrl", () => {
  it("pins the agent version and escapes the id", () => {
    expect(agentWebsocketUrl("agent-12345678")).toBe(
      `wss://api.cartesia.ai/v1/agents/websocket/agent-12345678?cartesia_version=${AGENT_VERSION}`,
    );
    expect(agentWebsocketUrl("a/b")).toContain("a%2Fb");
  });

  it("is pinned to the Agents version, which is not the text-to-speech one", () => {
    expect(AGENT_VERSION).toBe("2026-08-14");
  });
});

describe("createAgentToken", () => {
  const config = { apiKey: "key", agentId: "agent-12345678" };

  it("asks for an agent grant only, short-lived, and returns just the token", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => ({ token: "tok_live" }) }));
    expect(await createAgentToken(config, { fetchImpl, seconds: 300 })).toEqual({ token: "tok_live", expiresIn: 300 });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(ACCESS_TOKEN_API);
    expect(init.headers.authorization).toBe("Bearer key");
    expect(init.headers["cartesia-version"]).toBe(AGENT_VERSION);
    expect(JSON.parse(init.body)).toEqual({ grants: { agent: true }, expires_in: 300 });
  });

  it.each([
    ["the call fails", async () => { throw new Error("network"); }],
    ["they refuse it", async () => ({ ok: false, status: 402 })],
    ["the answer is not JSON", async () => ({ ok: true, json: async () => { throw new Error("bad"); } })],
    ["there is no token in it", async () => ({ ok: true, json: async () => ({}) })],
    ["the token is empty", async () => ({ ok: true, json: async () => ({ token: "  " }) })],
  ])("comes back null when %s", async (_name, fetchImpl) => {
    expect(await createAgentToken(config, { fetchImpl: vi.fn(fetchImpl) })).toBeNull();
  });
});
