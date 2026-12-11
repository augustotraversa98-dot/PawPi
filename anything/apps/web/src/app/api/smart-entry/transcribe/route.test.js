// @vitest-environment node
// POST /api/smart-entry/transcribe: dormant behind the switch and the key, caps on size, format and length, and nothing
// about the audio or the transcript in the logs. The provider is a stubbed fetch: no network, no real key.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { inspectAudio, MAX_AUDIO_BYTES } from "@/app/api/utils/smartEntry/audio";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));
vi.mock("@/app/api/utils/rateLimit", () => ({ enforceRateLimit: vi.fn() }));

const u32 = (n, le = false) => {
  const b = Buffer.alloc(4);
  if (le) b.writeUInt32LE(n);
  else b.writeUInt32BE(n);
  return b;
};
/** A WAV of `seconds` at 8000 bytes per second, carrying a marker that must never be logged. */
/** The 16 "fmt " bytes: PCM, mono, 8 kHz, 8-bit (8000 bytes a second) unless a field is overridden. */
function wavFmt({ format = 1, channels = 1, sampleRate = 8000, byteRate = 8000, blockAlign = 1, bits = 8 } = {}) {
  const b = Buffer.alloc(16);
  b.writeUInt16LE(format, 0);
  b.writeUInt16LE(channels, 2);
  b.writeUInt32LE(sampleRate, 4);
  b.writeUInt32LE(byteRate, 8);
  b.writeUInt16LE(blockAlign, 12);
  b.writeUInt16LE(bits, 14);
  return b;
}
function wav(seconds, { claim, byteRate = 8000 } = {}) {
  const data = Buffer.alloc(Math.round(seconds * 8000));
  data.write("zebra-audio");
  const fmt = Buffer.concat([Buffer.from("fmt "), u32(16, true), wavFmt({ byteRate })]);
  const body = Buffer.concat([Buffer.from("WAVE"), fmt, Buffer.from("data"), u32(claim ?? data.length, true), data]);
  return Buffer.concat([Buffer.from("RIFF"), u32(body.length, true), body]);
}
const box = (type, content) => Buffer.concat([u32(content.length + 8), Buffer.from(type), content]);
function m4a(seconds, version = 0) {
  const mvhd =
    version === 0
      ? Buffer.concat([Buffer.alloc(12), u32(1000), u32(seconds * 1000), Buffer.alloc(80)])
      : Buffer.concat([Buffer.from([1, 0, 0, 0]), Buffer.alloc(16), u32(1000), u32(0), u32(seconds * 1000), Buffer.alloc(80)]);
  return Buffer.concat([box("ftyp", Buffer.from("M4A \0\0\0\0")), box("mdat", Buffer.alloc(32)), box("moov", box("mvhd", mvhd))]);
}

// The multipart body is serialised first, so the request carries plain bytes like one that arrives from the network.
async function post(audio, { language, keyterms, field = "audio", headers = {} } = {}) {
  const form = new FormData();
  if (audio) form.append(field, new Blob([audio]), "secret-name.m4a");
  if (language !== undefined) form.append("language", language);
  if (keyterms !== undefined) form.append("keyterms", keyterms);
  const encoded = new Response(form);
  const type = encoded.headers.get("content-type");
  return new Request("http://localhost/api/smart-entry/transcribe", {
    method: "POST",
    body: Buffer.from(await encoded.arrayBuffer()),
    headers: { "content-type": type, ...headers },
  });
}

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
let provider;
let logs;
const logged = () => logs.flatMap((s) => s.mock.calls).map((a) => a.map(String).join(" ")).join("\n");

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("SMART_ENTRY_ENABLED", "1");
  vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "7"); // the caller below (user_profiles.id 7)
  vi.stubEnv("ELEVENLABS_API_KEY", "test-key");
  vi.stubEnv("ELEVENLABS_STT_MODEL", "");
  vi.stubEnv("DEEPGRAM_API_KEY", "");
  vi.stubEnv("ASSEMBLYAI_API_KEY", "");
  vi.stubEnv("SMART_ENTRY_STT_PROVIDER", "");
  vi.stubEnv("SMART_ENTRY_MAX_AUDIO_SECONDS", "");
  provider = vi.fn(async () => reply({ text: " le puse la zebra ", audio_duration_secs: 3 }));
  vi.stubGlobal("fetch", provider);
  logs = ["log", "info", "warn", "error", "debug"].map((l) => vi.spyOn(console, l).mockImplementation(() => {}));
  auth.mockResolvedValue({ user: { id: 11 } });
  resolveUserId.mockResolvedValue(7);
  enforceRateLimit.mockResolvedValue(null);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("dormant", () => {
  it("switch off → 404 { disabled: true }: no sign-in check, no upload read, no provider call", async () => {
    vi.stubEnv("SMART_ENTRY_ENABLED", "");
    const request = await post(wav(1));
    const read = vi.spyOn(request.body, "getReader");
    const res = await POST(request);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ disabled: true });
    for (const f of [provider, auth, resolveUserId, enforceRateLimit, read]) expect(f).not.toHaveBeenCalled();
  });

  it.each([undefined, "", "1, 2"])("a caller not on the allowlist (%s) → 403 not_available: no upload read, no provider call", async (value) => {
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", value);
    const request = await post(wav(1));
    const read = vi.spyOn(request.body, "getReader");
    const res = await POST(request);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Quick add isn't available for this account", code: "not_available" });
    for (const f of [provider, enforceRateLimit, read]) expect(f).not.toHaveBeenCalled();
  });

  it("no ELEVENLABS_API_KEY → a clean 503 before the upload is read", async () => {
    vi.stubEnv("ELEVENLABS_API_KEY", "");
    const request = await post(wav(1));
    const read = vi.spyOn(request.body, "getReader");
    const res = await POST(request);
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("not_configured");
    expect(read).not.toHaveBeenCalled();
    expect(provider).not.toHaveBeenCalled();
  });

  it("401 signed out, 403 with no profile, 429 when limited — all before the provider", async () => {
    auth.mockResolvedValueOnce(null);
    expect((await POST(await post(wav(1)))).status).toBe(401);
    resolveUserId.mockResolvedValueOnce(null);
    expect((await POST(await post(wav(1)))).status).toBe(403);
    enforceRateLimit.mockResolvedValueOnce(Response.json({}, { status: 429 }));
    expect((await POST(await post(wav(1)))).status).toBe(429);
    expect(provider).not.toHaveBeenCalled();
    await POST(await post(wav(1)));
    expect(enforceRateLimit.mock.calls.slice(-4).map((c) => [c[0], c[2]])).toEqual([
      ["smart_entry_transcribe", { userId: 7 }],
      ["smart_entry_transcribe_daily", { userId: 7 }],
      ["smart_entry_transcribe_monthly", { userId: 7 }],
      ["smart_entry_transcribe_all_daily", { subject: "smart-entry:all" }],
    ]);
  });
});

describe("caps", () => {
  it.each([
    ["no file", () => post(null), 400, "audio_required"],
    ["another field name", () => post(wav(1), { field: "file" }), 400, "audio_required"],
    ["an empty file", () => post(Buffer.alloc(0)), 400, "audio_required"],
    ["a bad language", () => post(wav(1), { language: "fr" }), 400, "bad_language"],
    ["not audio", () => post(Buffer.from("<html>hello hello hello</html>")), 415, "audio_type"],
    ["an unreadable length", () => post(box("ftyp", Buffer.from("M4A \0\0\0\0"))), 415, "audio_type"],
    ["too long (WAV)", () => post(wav(70)), 413, "too_long"],
    ["too long (M4A)", () => post(m4a(90)), 413, "too_long"],
    ["a WAV whose header claims it is short", () => post(wav(70, { claim: 100 })), 413, "too_long"],
    ["too many bytes", () => post(Buffer.alloc(MAX_AUDIO_BYTES + 1)), 413, "too_large"],
    ["a body past the cap", () => post(Buffer.alloc(MAX_AUDIO_BYTES + 200 * 1024)), 413, "too_large"],
    ["a declared length past the cap", () => post(wav(1), { headers: { "content-length": String(50 * 1024 * 1024) } }), 413, "too_large"],
  ])("%s → %i", async (_label, make, status, code) => {
    const res = await POST(await make());
    expect(res.status).toBe(status);
    expect((await res.json()).code).toBe(code);
    expect(provider).not.toHaveBeenCalled();
  });

  it("reads the length from M4A headers (both versions) and WAV data", () => {
    expect(inspectAudio(m4a(12))).toMatchObject({ mime: "audio/mp4", seconds: 12 });
    expect(inspectAudio(m4a(12, 1))).toMatchObject({ seconds: 12 });
    expect(inspectAudio(wav(2.5))).toMatchObject({ mime: "audio/wav", seconds: 2.5 });
    expect(inspectAudio(Buffer.from("RIFF0000WAVEjunk"))).toBeNull();
  });

  // A header can lie so that minutes of audio read as seconds here, while the provider decodes (and bills) every minute.
  it("does not believe a WAV byte rate its own format fields contradict", () => {
    expect(inspectAudio(wav(70, { byteRate: 8000 * 30 }))).toBeNull();
  });

  it("an M4A whose headers claim 5 s but whose sample table holds 90 s is too long", async () => {
    const full = (type, content) => box(type, Buffer.concat([Buffer.alloc(4), content]));
    const mvhd = full("mvhd", Buffer.concat([Buffer.alloc(8), u32(1000), u32(5000), Buffer.alloc(80)]));
    const mdhd = full("mdhd", Buffer.concat([Buffer.alloc(8), u32(8000), u32(5 * 8000), Buffer.alloc(4)]));
    // 90 s at 8 kHz in AAC frames of 1024 ticks, listed in stts.
    const stts = full("stts", Buffer.concat([u32(1), u32(Math.ceil((90 * 8000) / 1024)), u32(1024)]));
    const trak = box("trak", box("mdia", Buffer.concat([mdhd, box("minf", box("stbl", stts))])));
    const forged = Buffer.concat([box("ftyp", Buffer.from("M4A \0\0\0\0")), box("mdat", Buffer.alloc(32)), box("moov", Buffer.concat([mvhd, trak]))]);
    expect(inspectAudio(forged).seconds).toBeGreaterThan(89);
    const res = await POST(await post(forged));
    expect(res.status).toBe(413);
    expect(provider).not.toHaveBeenCalled();
  });

  it("a fragmented M4A (samples outside the tables) is refused", () => {
    expect(inspectAudio(Buffer.concat([m4a(5), box("moof", Buffer.alloc(8))]))).toBeNull();
  });

  it("a recording the provider measures as too long returns no text", async () => {
    provider.mockResolvedValue(reply({ text: "long", audio_duration_secs: 900 }));
    expect((await POST(await post(m4a(5)))).status).toBe(413);
  });
});

describe("the proxy", () => {
  it("sends the documented request and returns only the text", async () => {
    const res = await POST(await post(m4a(5), { language: "es" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: "le puse la zebra" });
    expect(provider).toHaveBeenCalledTimes(1);
    const [url, init] = provider.mock.calls[0];
    expect(url).toBe("https://api.elevenlabs.io/v1/speech-to-text");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ "xi-api-key": "test-key" });
    expect(init.signal).toBeDefined();
    expect(init.body.get("model_id")).toBe("scribe_v2");
    expect(init.body.get("language_code")).toBe("es");
    expect(init.body.get("diarize")).toBe("false");
    const file = init.body.get("file");
    expect(file.name).toBe("audio.m4a"); // never the client's file name
    expect(file.type).toBe("audio/mp4");
  });

  it("with Deepgram chosen: the raw audio goes to Deepgram with the pets' names as keyterms", async () => {
    vi.stubEnv("DEEPGRAM_API_KEY", "dg-key");
    provider.mockImplementation(async () =>
      reply({ metadata: { duration: 3 }, results: { channels: [{ alternatives: [{ transcript: "Mango comió" }] }] } }),
    );
    const res = await POST(await post(m4a(5), { language: "es", keyterms: "Mango, Luna" }));
    expect(await res.json()).toEqual({ text: "Mango comió" });
    const [url, init] = provider.mock.calls[0];
    expect(new URL(url).searchParams.getAll("keyterm")).toEqual(["Mango", "Luna"]);
    expect(init.headers).toEqual({ Authorization: "Token dg-key", "Content-Type": "audio/mp4" });
    expect(logged()).toContain('"provider":"deepgram"');
    expect(logged()).not.toContain("Mango");
  });

  it("SMART_ENTRY_MAX_AUDIO_SECONDS lowers the cap on one take", async () => {
    vi.stubEnv("SMART_ENTRY_MAX_AUDIO_SECONDS", "20");
    const res = await POST(await post(wav(30)));
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ code: "too_long", error: "Recordings can be up to 20 seconds" });
    expect(provider).not.toHaveBeenCalled();
  });

  it("lets the provider detect the language when none is given", async () => {
    await POST(await post(wav(2)));
    expect(provider.mock.calls[0][1].body.has("language_code")).toBe(false);
  });

  it.each([
    ["a provider error", async () => reply({ detail: "zebra" }, 422)],
    ["a timeout", async () => Promise.reject(new Error("zebra timeout"))],
    ["an unusable answer", async () => reply({ words: [] })],
  ])("%s → 200 degraded, never a 500", async (_label, respond) => {
    provider.mockImplementation(respond);
    const res = await POST(await post(wav(2)));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: "", degraded: true });
  });

  it("logs outcome, size, length and latency — never the audio, the file name or the words", async () => {
    await POST(await post(wav(2)));
    provider.mockImplementation(async () => Promise.reject(new Error("zebra")));
    await POST(await post(wav(2)));
    resolveUserId.mockRejectedValue(new Error("zebra"));
    expect((await POST(await post(wav(2)))).status).toBe(500);
    expect(logged()).not.toMatch(/zebra|secret-name|puse|test-key/);
    expect(logged()).toContain('"outcome":"ok"');
    expect(logged()).toContain('"seconds":2');
  });
});

describe("voice for everyone (owner decision 2026-12-10)", () => {
  it("never reads the insights choice: an owner who opted out still gets the text", async () => {
    sql.mockResolvedValue([{ opted_in: false }]);
    const res = await POST(await post(wav(3)));
    expect(res.status).toBe(200);
    expect((await res.json()).text).toBe("le puse la zebra");
    const queries = sql.mock.calls.map((c) => (Array.isArray(c[0]) ? c[0].join("?") : String(c[0]))).join("\n");
    expect(queries).not.toMatch(/insights_consents/);
  });
});

describe("anonymous usage meter", () => {
  const meterCalls = () => sql.mock.calls.filter((c) => Array.isArray(c[0]) && c[0].join("?").includes("app_record_voice_usage"));

  it("counts a take with provider, success and seconds, and nothing about the person", async () => {
    sql.mockResolvedValue([{ ok: true }]);
    await POST(await post(wav(3)));
    const [call] = meterCalls();
    expect(call.slice(1)).toEqual(["elevenlabs", true, 3]);
    expect(call.slice(1)).not.toContain(7);
  });

  it("counts a provider failure; a meter error never reaches the person", async () => {
    provider.mockImplementation(async () => reply({}, 500));
    sql.mockRejectedValue(Object.assign(new Error("down"), { code: "08006" }));
    const res = await POST(await post(wav(2)));
    expect(await res.json()).toEqual({ text: "", degraded: true });
  });

  it("no provider call (refused before) → nothing counted", async () => {
    await POST(await post(null));
    expect(meterCalls()).toHaveLength(0);
  });
});
