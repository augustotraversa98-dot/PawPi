// @vitest-environment node
// POST /api/smart-entry/stream: live voice. Switch, sign-in, allowlist, config and the SAME buckets as a recorded take all
// come before the (stubbed) token call; every AssemblyAI setting is chosen by the server; the token is never logged.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "./route";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null, runWithTx: (_tx, fn) => fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));
vi.mock("@/app/api/utils/rateLimit", () => ({ enforceRateLimit: vi.fn() }));

const TOKEN = "tok-secret-zebra";
const post = (body) =>
  new Request("http://localhost/api/smart-entry/stream", { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
let provider;
let logs;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("SMART_ENTRY_ENABLED", "1");
  vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "7");
  vi.stubEnv("SMART_ENTRY_STT_PROVIDER", "");
  vi.stubEnv("SMART_ENTRY_STREAMING", "");
  vi.stubEnv("ASSEMBLYAI_API_KEY", "aai-key");
  vi.stubEnv("ASSEMBLYAI_REGION", "");
  vi.stubEnv("ASSEMBLYAI_STREAMING_MODEL", "");
  vi.stubEnv("ASSEMBLYAI_STREAMING_DOMAIN", "");
  vi.stubEnv("SMART_ENTRY_MAX_AUDIO_SECONDS", "60");
  vi.stubEnv("DEEPGRAM_API_KEY", "");
  vi.stubEnv("ELEVENLABS_API_KEY", "");
  provider = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ token: TOKEN, expires_in_seconds: 30 }) }));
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

describe("POST /api/smart-entry/stream", () => {
  it("a conversation gets one longer line (10 min cap) with a 1.5 s turn silence; a take does not", async () => {
    const res = await POST(post({ language: "es", conversation: true }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(JSON.parse(provider.mock.calls[0][1].body)).toEqual({ product: "streaming", expires_in_seconds: 30, max_session_duration_seconds: 600 });
    expect(new URL(data.url).searchParams.get("max_turn_silence")).toBe("1500");
    const take = await (await POST(post({ language: "es" }))).json();
    expect(new URL(take.url).searchParams.has("max_turn_silence")).toBe(false);
    expect(JSON.parse(provider.mock.calls[1][1].body).max_session_duration_seconds).toBe(90);
  });

  it("mints a short EU token and answers a Vet Mode socket address; the token is never logged", async () => {
    const res = await POST(post({ language: "es", keyterms: "Mango, Luna" }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.sampleRate).toBe(16000);
    expect(data.maxSeconds).toBe(60);

    const [tokenUrl, init] = provider.mock.calls[0];
    expect(tokenUrl).toBe("https://token.eu.assemblyai.com/v1/token");
    expect(init.method).toBe("POST");
    expect(init.headers.authorization).toBe("aai-key");
    expect(JSON.parse(init.body)).toEqual({ product: "streaming", expires_in_seconds: 30, max_session_duration_seconds: 90 });

    const url = new URL(data.url);
    expect(`${url.protocol}//${url.host}${url.pathname}`).toBe("wss://streaming.eu.assemblyai.com/v3/ws");
    expect(url.searchParams.get("token")).toBe(TOKEN);
    expect(url.searchParams.get("domain")).toBe("veterinary-v1");
    expect(url.searchParams.get("speech_model")).toBe("assemblyai-stt-3-7-realtime");
    expect(url.searchParams.get("sample_rate")).toBe("16000");
    expect(url.searchParams.get("encoding")).toBe("pcm_s16le");
    expect(JSON.parse(url.searchParams.get("language_codes"))).toEqual(["es"]);
    expect(JSON.parse(url.searchParams.get("keyterms_prompt"))).toEqual(["Mango", "Luna"]);
    expect(url.searchParams.has("api_key")).toBe(false);

    // A live take draws on exactly the recorded take's buckets.
    expect(enforceRateLimit.mock.calls.map((c) => c[0])).toEqual([
      "smart_entry_transcribe",
      "smart_entry_transcribe_daily",
      "smart_entry_transcribe_monthly",
      "smart_entry_transcribe_all_daily",
    ]);
    expect(logged()).not.toContain(TOKEN);
    expect(logged()).not.toContain("aai-key");
    expect(logged()).not.toContain("Mango");
  });

  it("steers between Spanish and English when no language is given, and leaves keyterms out when there are none", async () => {
    const res = await POST(post());
    const url = new URL((await res.json()).url);
    expect(JSON.parse(url.searchParams.get("language_codes"))).toEqual(["es", "en"]);
    expect(url.searchParams.has("keyterms_prompt")).toBe(false);
  });

  it("honours the region, model and Vet Mode switches", async () => {
    vi.stubEnv("ASSEMBLYAI_REGION", "us");
    vi.stubEnv("ASSEMBLYAI_STREAMING_MODEL", "assemblyai-stt-3-7-realtime-agent");
    vi.stubEnv("ASSEMBLYAI_STREAMING_DOMAIN", "off");
    const res = await POST(post({ language: "en" }));
    const url = new URL((await res.json()).url);
    expect(provider.mock.calls[0][0]).toBe("https://token.us.assemblyai.com/v1/token");
    expect(url.host).toBe("streaming.us.assemblyai.com");
    expect(url.searchParams.get("speech_model")).toBe("assemblyai-stt-3-7-realtime-agent");
    expect(url.searchParams.has("domain")).toBe(false);
  });

  it("is off (503, no token) when SMART_ENTRY_STREAMING=off or AssemblyAI is not the provider", async () => {
    vi.stubEnv("SMART_ENTRY_STREAMING", "off");
    expect((await POST(post({}))).status).toBe(503);
    vi.stubEnv("SMART_ENTRY_STREAMING", "");
    vi.stubEnv("SMART_ENTRY_STT_PROVIDER", "deepgram");
    vi.stubEnv("DEEPGRAM_API_KEY", "dg");
    expect((await POST(post({}))).status).toBe(503);
    expect(provider).not.toHaveBeenCalled();
  });

  it("refuses before any token: switch off (404), signed out (401), not allowed (403), limited (429), bad language (400)", async () => {
    vi.stubEnv("SMART_ENTRY_ENABLED", "");
    expect((await POST(post({}))).status).toBe(404);
    vi.stubEnv("SMART_ENTRY_ENABLED", "1");

    auth.mockResolvedValueOnce(null);
    expect((await POST(post({}))).status).toBe(401);

    resolveUserId.mockResolvedValueOnce(99);
    expect((await POST(post({}))).status).toBe(403);

    expect((await POST(post({ language: "fr" }))).status).toBe(400);
    expect(provider).not.toHaveBeenCalled();
  });

  it("limited (429): the token asked for during the limit checks is dropped, never answered", async () => {
    enforceRateLimit.mockResolvedValueOnce(Response.json({ error: "Too many" }, { status: 429 }));
    const res = await POST(post({}));
    expect(res.status).toBe(429);
    expect(JSON.stringify(await res.json())).not.toContain(TOKEN);
    expect(logged()).not.toContain(TOKEN);
  });

  it("PERF: the token is asked for while the limits are checked, not after them", async () => {
    let releaseLimits;
    const limitsGate = new Promise((r) => { releaseLimits = r; });
    enforceRateLimit.mockImplementation(() => limitsGate.then(() => null));
    const pending = POST(post({}));
    for (let i = 0; i < 20 && provider.mock.calls.length === 0; i += 1) await new Promise((r) => setTimeout(r, 0));
    expect(provider).toHaveBeenCalledTimes(1); // limits still pending
    releaseLimits();
    expect((await pending).status).toBe(200);
  });

  it("answers 503 when AssemblyAI refuses the token, so the app records instead", async () => {
    provider.mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({}) });
    const res = await POST(post({}));
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("unavailable");
  });
});
