// @vitest-environment node
// Text-to-speech providers: which one a setting picks, which voice a line gets, and the exact request each provider
// receives. Cartesia is PawPi's voice from 2026-12-14 (startups grant); AssemblyAI and ElevenLabs stay as fallbacks.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { synthesize, ttsConfig, voiceFor } from "./tts";

const VOICE = "a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const VOICE_EN = "b1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const VOICE_BIZ = "c1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const KEYS = [
  "SMART_ENTRY_TTS_PROVIDER",
  "CARTESIA_API_KEY",
  "CARTESIA_VOICE_ID",
  "CARTESIA_VOICE_ID_ES",
  "CARTESIA_VOICE_ID_EN",
  "CARTESIA_VOICE_ID_BUSINESS",
  "CARTESIA_TTS_MODEL",
  "ASSEMBLYAI_API_KEY",
  "ELEVENLABS_API_KEY",
  "ELEVENLABS_VOICE_ID",
  "ELEVENLABS_VOICE_ID_ES",
  "ELEVENLABS_VOICE_ID_EN",
  "SMART_ENTRY_STT_PROVIDER",
];

let fetchMock;

beforeEach(() => {
  for (const key of KEYS) vi.stubEnv(key, "");
  fetchMock = vi.fn(async () => ({ ok: true, status: 200, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("ttsConfig", () => {
  it("is off when nothing is set", () => {
    expect(ttsConfig()).toBeNull();
  });

  it("picks Cartesia on its own once its key and a voice are set", () => {
    vi.stubEnv("CARTESIA_API_KEY", "sk_car_test");
    vi.stubEnv("CARTESIA_VOICE_ID_ES", VOICE);
    expect(ttsConfig()).toMatchObject({ provider: "cartesia", voice: VOICE, model: "sonic-3.5" });
  });

  it("stays off with a key but no voice", () => {
    vi.stubEnv("CARTESIA_API_KEY", "sk_car_test");
    expect(ttsConfig()).toBeNull();
  });

  it("comes before AssemblyAI when both are available", () => {
    vi.stubEnv("CARTESIA_API_KEY", "sk_car_test");
    vi.stubEnv("CARTESIA_VOICE_ID", VOICE);
    vi.stubEnv("ASSEMBLYAI_API_KEY", "aai");
    vi.stubEnv("SMART_ENTRY_STT_PROVIDER", "assemblyai");
    expect(ttsConfig().provider).toBe("cartesia");
  });

  it("obeys the setting, so AssemblyAI still wins when it is chosen", () => {
    vi.stubEnv("SMART_ENTRY_TTS_PROVIDER", "assemblyai");
    vi.stubEnv("CARTESIA_API_KEY", "sk_car_test");
    vi.stubEnv("CARTESIA_VOICE_ID", VOICE);
    vi.stubEnv("ASSEMBLYAI_API_KEY", "aai");
    expect(ttsConfig().provider).toBe("assemblyai");
  });

  it('is off with "off", whatever keys are set', () => {
    vi.stubEnv("SMART_ENTRY_TTS_PROVIDER", "off");
    vi.stubEnv("CARTESIA_API_KEY", "sk_car_test");
    vi.stubEnv("CARTESIA_VOICE_ID", VOICE);
    expect(ttsConfig()).toBeNull();
  });
});

describe("voiceFor", () => {
  const config = { voice: VOICE, voices: { es: VOICE, en: VOICE_EN }, businessVoice: VOICE_BIZ };

  it("reads a Spanish line in the Spanish voice, an English one in the English voice", () => {
    expect(voiceFor(config, "es")).toBe(VOICE);
    expect(voiceFor(config, "en")).toBe(VOICE_EN);
    expect(voiceFor(config, "es-AR")).toBe(VOICE);
  });

  it("gives the business panel its own voice, in either language", () => {
    expect(voiceFor(config, "es", { business: true })).toBe(VOICE_BIZ);
    expect(voiceFor(config, "en", { business: true })).toBe(VOICE_BIZ);
  });

  it("falls back to the app's voice when no business voice is set", () => {
    expect(voiceFor({ voice: VOICE }, "es", { business: true })).toBe(VOICE);
  });
});

describe("synthesize with Cartesia", () => {
  const config = () => {
    vi.stubEnv("CARTESIA_API_KEY", "sk_car_test");
    vi.stubEnv("CARTESIA_VOICE_ID_ES", VOICE);
    vi.stubEnv("CARTESIA_VOICE_ID_BUSINESS", VOICE_BIZ);
    return ttsConfig();
  };

  it("asks for MP3 in the line's language, with the version pinned", async () => {
    const audio = await synthesize(config(), { text: "¿Qué días corrió Mango?", language: "es" });
    expect(new Uint8Array(audio)).toEqual(new Uint8Array([1, 2, 3]));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.cartesia.ai/tts/bytes");
    expect(init.headers["cartesia-version"]).toBe("2026-03-01");
    expect(init.headers.authorization).toBe("Bearer sk_car_test");
    expect(JSON.parse(init.body)).toEqual({
      model_id: "sonic-3.5",
      transcript: "¿Qué días corrió Mango?",
      voice: { mode: "id", id: VOICE },
      locale: "es",
      output_format: { container: "mp3", sample_rate: 44100, bit_rate: 64000 },
    });
  });

  it("uses the business voice for a business line", async () => {
    await synthesize(config(), { text: "Listo.", language: "es", business: true });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).voice).toEqual({ mode: "id", id: VOICE_BIZ });
  });

  it("throws with the status when Cartesia refuses", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 402 });
    await expect(synthesize(config(), { text: "Hola", language: "es" })).rejects.toMatchObject({ status: 402 });
  });

  it("throws when the answer is empty", async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(0) });
    await expect(synthesize(config(), { text: "Hola", language: "es" })).rejects.toThrow();
  });
});
