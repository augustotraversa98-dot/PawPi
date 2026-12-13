// @vitest-environment node
// POST /api/smart-entry/speak: on with AssemblyAI when it already does speech-to-text (or as chosen), off with "off"; switch, sign-in, allowlist, provider, input
// and limits all come before the (stubbed) provider call; the text is never logged.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "./route";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null, runWithTx: (_tx, fn) => fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));
vi.mock("@/app/api/utils/rateLimit", () => ({ enforceRateLimit: vi.fn() }));

const SECRET = "¿Qué días corrió Mango zebra?";
const post = (body) => new Request("http://localhost/api/smart-entry/speak", { method: "POST", body: JSON.stringify(body) });
let provider;
let logs;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("SMART_ENTRY_ENABLED", "1");
  vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "7");
  vi.stubEnv("SMART_ENTRY_TTS_PROVIDER", "assemblyai");
  vi.stubEnv("ASSEMBLYAI_API_KEY", "aai-key");
  vi.stubEnv("ASSEMBLYAI_REGION", "");
  vi.stubEnv("ELEVENLABS_API_KEY", "");
  vi.stubEnv("ELEVENLABS_VOICE_ID", "");
  vi.stubEnv("ELEVENLABS_VOICE_ID_ES", "");
  vi.stubEnv("ELEVENLABS_VOICE_ID_EN", "");
  provider = vi.fn(async () => ({ ok: true, status: 200, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }));
  vi.stubGlobal("fetch", provider);
  logs = ["log", "info", "warn", "error"].map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
  auth.mockResolvedValue({ user: { id: 11 } });
  resolveUserId.mockResolvedValue(7);
  enforceRateLimit.mockResolvedValue(null);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const logged = () => logs.flatMap((spy) => spy.mock.calls).map((args) => args.map(String).join(" ")).join("\n");

describe("POST /api/smart-entry/speak", () => {
  it("reads the question aloud with AssemblyAI (EU) and returns MP3; the text is never logged", async () => {
    const res = await POST(post({ text: SECRET, locale: "es" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("audio/mpeg");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    const [url, init] = provider.mock.calls[0];
    expect(url).toBe("https://tts.eu.assemblyai.com/v1/openai/audio/speech");
    expect(init.headers.authorization).toBe("Bearer aai-key");
    expect(JSON.parse(init.body)).toEqual({ model: "assemblyai-tts-1-1", input: SECRET, voice: "alloy", response_format: "mp3", language: "es" });
    expect(enforceRateLimit.mock.calls.map((c) => c[0])).toEqual([
      "smart_entry_speak",
      "smart_entry_speak_daily",
      "smart_entry_speak_monthly",
      "smart_entry_speak_all_daily",
    ]);
    expect(logged()).not.toContain("zebra");
  });

  it("ElevenLabs when chosen, and only with a voice id", async () => {
    vi.stubEnv("SMART_ENTRY_TTS_PROVIDER", "elevenlabs");
    vi.stubEnv("ELEVENLABS_API_KEY", "el-key");
    expect((await POST(post({ text: SECRET, locale: "es" }))).status).toBe(503);
    vi.stubEnv("ELEVENLABS_VOICE_ID", "AbC123xyz0");
    expect((await POST(post({ text: SECRET, locale: "en" }))).status).toBe(200);
    expect(provider.mock.calls[0][0]).toBe("https://api.elevenlabs.io/v1/text-to-speech/AbC123xyz0?output_format=mp3_44100_64");
    expect(JSON.parse(provider.mock.calls[0][1].body)).toEqual({ text: SECRET, model_id: "eleven_flash_v2_5", language_code: "en" });
  });

  // Tats: an Argentine voice for Spanish, a native one for English.
  it("ElevenLabs picks the voice of the line's language", async () => {
    vi.stubEnv("SMART_ENTRY_TTS_PROVIDER", "elevenlabs");
    vi.stubEnv("ELEVENLABS_API_KEY", "el-key");
    vi.stubEnv("ELEVENLABS_VOICE_ID_ES", "ArgVoice01");
    expect((await POST(post({ text: SECRET, locale: "es" }))).status).toBe(200);
    expect(provider.mock.calls[0][0]).toContain("/text-to-speech/ArgVoice01?");
    vi.stubEnv("ELEVENLABS_VOICE_ID_EN", "EngVoice01");
    expect((await POST(post({ text: SECRET, locale: "en" }))).status).toBe(200);
    expect(provider.mock.calls[1][0]).toContain("/text-to-speech/EngVoice01?");
    expect((await POST(post({ text: SECRET, locale: "es" }))).status).toBe(200);
    expect(provider.mock.calls[2][0]).toContain("/text-to-speech/ArgVoice01?");
  });

  it.each([
    ["switch off", () => vi.stubEnv("SMART_ENTRY_ENABLED", ""), 404],
    ["signed out", () => auth.mockResolvedValue(null), 401],
    ["not on the allowlist", () => vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "1"), 403],
    ["switched off", () => vi.stubEnv("SMART_ENTRY_TTS_PROVIDER", "off"), 503],
    [
      "not chosen, and AssemblyAI is not the speech-to-text provider",
      () => {
        vi.stubEnv("SMART_ENTRY_TTS_PROVIDER", "");
        vi.stubEnv("SMART_ENTRY_STT_PROVIDER", "deepgram");
      },
      503,
    ],
    ["over the limit", () => enforceRateLimit.mockResolvedValue(Response.json({}, { status: 429 })), 429],
  ])("%s → %i and no provider call", async (_name, arrange, status) => {
    arrange();
    expect((await POST(post({ text: SECRET, locale: "es" }))).status).toBe(status);
    expect(provider).not.toHaveBeenCalled();
  });

  it("not chosen: on with AssemblyAI when AssemblyAI already does speech-to-text (a conversation needs a voice)", async () => {
    vi.stubEnv("SMART_ENTRY_TTS_PROVIDER", "");
    vi.stubEnv("SMART_ENTRY_STT_PROVIDER", "");
    expect((await POST(post({ text: SECRET, locale: "es" }))).status).toBe(200);
    expect(provider.mock.calls[0][0]).toBe("https://tts.eu.assemblyai.com/v1/openai/audio/speech");
  });

  it("refuses empty, too long or unknown-locale text before any limit or provider call", async () => {
    for (const body of [{ text: "", locale: "es" }, { text: "a".repeat(241), locale: "es" }, { text: "hola", locale: "fr" }]) {
      expect((await POST(post(body))).status).toBe(400);
    }
    expect(enforceRateLimit).not.toHaveBeenCalled();
    expect(provider).not.toHaveBeenCalled();
  });

  it("a provider failure is a 502 with no text in the log", async () => {
    provider.mockResolvedValue({ ok: false, status: 500 });
    expect((await POST(post({ text: SECRET, locale: "es" }))).status).toBe(502);
    expect(logged()).toContain("provider_500");
    expect(logged()).not.toContain("zebra");
  });
});
