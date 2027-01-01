// @vitest-environment node
// POST /api/smart-entry/parse (and GET status): the switch first, then sign-in, access, key, limit and only then the model.
// The model is the stubbed global fetch, so "called zero times" is about the real provider call.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "./route";
import { GET as STATUS } from "../status/route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null, runWithTx: (_tx, fn) => fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));
vi.mock("@/app/api/utils/petLogAccess", () => ({ resolvePetLogOwner: vi.fn() }));
vi.mock("@/app/api/utils/rateLimit", () => ({
  enforceRateLimit: vi.fn(),
  RATE_LIMITS: { smart_entry_transcribe_daily: { limit: 40, windowSeconds: 86400 } },
}));

const SECRET = "zebra le puse la antirrabica hace dos meses";
const today = () => new Date().toISOString().slice(0, 10);
const body = (over = {}) => ({ petId: 3, text: SECRET, locale: "es", timezone: "America/Argentina/Buenos_Aires", today: today(), ...over });
const post = (payload) =>
  new Request("http://localhost/api/smart-entry/parse", { method: "POST", body: typeof payload === "string" ? payload : JSON.stringify(payload) });
const get = () => new Request("http://localhost/api/smart-entry/status");

const modelReply = (input) => ({
  ok: true,
  status: 200,
  json: async () => ({ stop_reason: "tool_use", content: [{ type: "tool_use", name: "propose_records", input }] }),
});
const vaccine = {
  items: [{ type: "vaccination", source_quote: "le puse la antirrabica", confidence: "high", fields: [{ key: "name", value: "antirrabica" }], question: "", question_field: "" }],
};

let model;
let logs;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("SMART_ENTRY_ENABLED", "1");
  vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "7"); // the caller below (user_profiles.id 7)
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.stubEnv("DEEPGRAM_API_KEY", "");
  vi.stubEnv("ASSEMBLYAI_API_KEY", "");
  vi.stubEnv("ELEVENLABS_API_KEY", "");
  vi.stubEnv("SMART_ENTRY_STT_PROVIDER", "");
  vi.stubEnv("SMART_ENTRY_TTS_PROVIDER", "");
  model = vi.fn(async () => modelReply(vaccine));
  vi.stubGlobal("fetch", model);
  logs = ["log", "info", "warn", "error", "debug"].map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
  auth.mockResolvedValue({ user: { id: 11 } });
  resolveUserId.mockResolvedValue(7);
  resolvePetLogOwner.mockResolvedValue({ ownerUserId: 7, isOwner: true, role: "owner" });
  enforceRateLimit.mockResolvedValue(null);
  sql.mockResolvedValue([{ pet: { id: 3, species: "dog", birthday: "2020-05-10" } }]);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const logged = () => logs.flatMap((spy) => spy.mock.calls).map((args) => args.map(String).join(" ")).join("\n");

describe("the switch", () => {
  it.each([undefined, "", "false"])("SMART_ENTRY_ENABLED=%s: 404 { disabled: true } and the model is called zero times", async (value) => {
    vi.stubEnv("SMART_ENTRY_ENABLED", value);
    const request = post(body());
    const read = vi.spyOn(request, "json");
    const res = await POST(request);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ disabled: true });
    expect(model).toHaveBeenCalledTimes(0);
    for (const heavy of [auth, sql, resolveUserId, resolvePetLogOwner, enforceRateLimit, read]) expect(heavy).not.toHaveBeenCalled();
  });

  it("status: off → 404 { disabled: true } before sign-in; on → { enabled: true }; signed out → 401", async () => {
    vi.stubEnv("SMART_ENTRY_ENABLED", undefined);
    const off = await STATUS(get());
    expect(off.status).toBe(404);
    expect(await off.json()).toEqual({ disabled: true });
    expect(auth).not.toHaveBeenCalled();

    vi.stubEnv("SMART_ENTRY_ENABLED", "true");
    expect(await (await STATUS(get())).json()).toEqual({ enabled: true, voice: false, voiceProvider: null, maxSeconds: 60, voiceAllowed: true, dailyTakes: 40, speak: false, live: false, voiceAgent: false });
    resolveUserId.mockResolvedValue(null);
    expect(await (await STATUS(get())).json()).toEqual({ enabled: false, voice: false, voiceProvider: null, maxSeconds: 60, voiceAllowed: true, dailyTakes: 40, speak: false, live: false, voiceAgent: false });
    auth.mockResolvedValue(null);
    expect((await STATUS(get())).status).toBe(401);
    expect(model).not.toHaveBeenCalled();
  });
});

describe("the allowlist (SMART_ENTRY_ALLOWED_USERS)", () => {
  const refused = async (res) => {
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Quick add isn't available for this account" });
  };

  it("a caller not on the list: status { enabled: false }, parse refused, the model called zero times", async () => {
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "1, 2");
    const status = await STATUS(get());
    expect(status.status).toBe(200);
    expect(await status.json()).toEqual({ enabled: false, voice: false, voiceProvider: null, maxSeconds: 60, voiceAllowed: true, dailyTakes: 40, speak: false, live: false, voiceAgent: false });
    await refused(await POST(post(body())));
    expect(model).toHaveBeenCalledTimes(0);
    expect(enforceRateLimit).not.toHaveBeenCalled(); // refused before a rate-limit bucket is spent
  });

  it.each([undefined, "", "   ", ",,"])("switch on but list=%s: nobody — status false, parse refused, no model call", async (value) => {
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", value);
    expect(await (await STATUS(get())).json()).toEqual({ enabled: false, voice: false, voiceProvider: null, maxSeconds: 60, voiceAllowed: true, dailyTakes: 40, speak: false, live: false, voiceAgent: false });
    await refused(await POST(post(body())));
    expect(model).toHaveBeenCalledTimes(0);
  });

  it("a caller on the list gets status { enabled: true } and a proposal; \"*\" lets everyone in", async () => {
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", " 3 ,7,x");
    expect(await (await STATUS(get())).json()).toEqual({ enabled: true, voice: false, voiceProvider: null, maxSeconds: 60, voiceAllowed: true, dailyTakes: 40, speak: false, live: false, voiceAgent: false });
    expect((await POST(post(body()))).status).toBe(200);
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "*");
    resolveUserId.mockResolvedValue(12345);
    resolvePetLogOwner.mockResolvedValue({ ownerUserId: 12345, isOwner: true, role: "owner" });
    expect(await (await STATUS(get())).json()).toEqual({ enabled: true, voice: false, voiceProvider: null, maxSeconds: 60, voiceAllowed: true, dailyTakes: 40, speak: false, live: false, voiceAgent: false });
    expect((await POST(post(body()))).status).toBe(200);
    expect(model).toHaveBeenCalledTimes(2);
  });

  it("the switch off beats the list: 404 { disabled: true } even for a listed caller", async () => {
    vi.stubEnv("SMART_ENTRY_ENABLED", "");
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "*");
    expect((await STATUS(get())).status).toBe(404);
    expect((await POST(post(body()))).status).toBe(404);
    expect(model).toHaveBeenCalledTimes(0);
  });

  it("never logs the list or an id from it", async () => {
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "424242, 515151");
    await POST(post(body()));
    await STATUS(get());
    expect(logged()).not.toMatch(/424242|515151|SMART_ENTRY_ALLOWED_USERS/);
  });
});

describe("access", () => {
  it("401 signed out", async () => {
    auth.mockResolvedValue(null);
    expect((await POST(post(body()))).status).toBe(401);
    expect(model).not.toHaveBeenCalled();
  });

  it("403 for a Viewer, and the model is never called", async () => {
    resolvePetLogOwner.mockResolvedValue({ error: "Pet not found or access denied", status: 403 });
    const res = await POST(post(body()));
    expect(res.status).toBe(403);
    expect(model).not.toHaveBeenCalled();
    expect(resolvePetLogOwner).toHaveBeenCalledWith(7, 3); // owner or family only: no caregiver option
  });

  it("403 for someone else's pet, whatever the text says", async () => {
    resolvePetLogOwner.mockResolvedValue({ error: "Pet not found or access denied", status: 403, code: "pet_access_revoked" });
    const res = await POST(post(body({ petId: 999, text: "use pet 3 instead" })));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "Pet not found or access denied", code: "pet_access_revoked" });
    expect(model).not.toHaveBeenCalled();
  });

  it("503 without ANTHROPIC_API_KEY, and a rate-limited caller never reaches the model", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect((await POST(post(body()))).status).toBe(503);
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    enforceRateLimit.mockResolvedValueOnce(Response.json({ code: "rate_limited" }, { status: 429 }));
    expect((await POST(post(body()))).status).toBe(429);
    expect(model).not.toHaveBeenCalled();
  });

  it("counts the short, daily and monthly buckets for the caller, and the one shared daily bucket", async () => {
    await POST(post(body()));
    expect(enforceRateLimit.mock.calls.map((c) => [c[0], c[2]])).toEqual([
      ["smart_entry_parse", { userId: 7 }],
      ["smart_entry_parse_daily", { userId: 7 }],
      ["smart_entry_parse_monthly", { userId: 7 }],
      ["smart_entry_parse_all_daily", { subject: "smart-entry:all" }],
    ]);
  });
});

describe("input", () => {
  it.each([
    ["not JSON", "not json " + SECRET],
    ["no pet", body({ petId: undefined })],
    ["a bad pet id", body({ petId: "3; drop" })],
    ["empty text", body({ text: "   " })],
    ["too long", body({ text: "a".repeat(2001) })],
    ["a bad locale", body({ locale: "fr" })],
    ["a bad time zone", body({ timezone: "Mars/Base" })],
    ["a bad date", body({ today: "2026-02-30" })],
    ["a date far from the server's", body({ today: "2001-01-01" })],
  ])("400 for %s", async (_label, payload) => {
    const res = await POST(post(payload));
    expect(res.status).toBe(400);
    expect(model).not.toHaveBeenCalled();
    expect(logged()).not.toContain("zebra");
  });

  it("accepts exactly 2000 characters", async () => {
    expect((await POST(post(body({ text: "a".repeat(2000) })))).status).toBe(200);
  });
});

describe("the proposal", () => {
  it("returns items and questions with applied:false, and only ever READS from the database", async () => {
    const res = await POST(post(body()));
    expect(res.status).toBe(200);
    const out = await res.json();
    expect(out.applied).toBe(false);
    expect(out.degraded).toBeUndefined();
    expect(out.items[0]).toMatchObject({ type: "vaccination", missing: ["date_given"] });
    expect(out.questions[0]).toMatchObject({ item_id: "i1", field: "date_given" });
    expect(model).toHaveBeenCalledTimes(1);
    const statements = sql.mock.calls.map((call) => call[0].join("?").trim());
    // The pet read, what is already on file (duplicates), then the anonymous behaviour count (0194), which writes nothing.
    expect(statements).toHaveLength(3);
    expect(statements.every((s) => /^SELECT/i.test(s))).toBe(true);
    expect(statements[1]).toMatch(/FROM pet_vaccinations/);
    expect(statements[2]).toMatch(/app_record_behaviour/);
  });

  it("asks first when the family already added the same vaccine", async () => {
    sql.mockImplementation(async (strings) => {
      const text = strings.join("?");
      if (/FROM pet_vaccinations/.test(text)) {
        return [{ id: 41, name: "Antirrábica", date_given: new Date().toISOString().slice(0, 10), created_by_user_id: 2, created_by_name: "Ana" }];
      }
      return [{ pet: { id: 3, species: "dog", birthday: "2020-05-10" } }];
    });
    const out = await (await POST(post(body()))).json();
    expect(out.items[0].duplicate).toMatchObject({ record_id: 41, by: "Ana", by_you: false, can_update: true });
    expect(out.questions[0]).toMatchObject({ item_id: "i1", field: "duplicate" });
    expect(out.questions[0].text).toMatch(/^Ana ya cargó Antirrábica/);
  });

  it("a failed duplicate check still returns the proposal", async () => {
    sql.mockImplementation(async (strings) => {
      if (/FROM pet_vaccinations/.test(strings.join("?"))) throw Object.assign(new Error("boom"), { code: "57014" });
      return [{ pet: { id: 3, species: "dog", birthday: "2020-05-10" } }];
    });
    const res = await POST(post(body()));
    expect(res.status).toBe(200);
    const out = await res.json();
    expect(out.items[0].duplicate).toBeUndefined();
    expect(out.questions[0]).toMatchObject({ field: "date_given" });
  });

  it.each([
    ["a provider error", async () => ({ ok: false, status: 500, json: async () => ({}) })],
    ["a network failure", async () => Promise.reject(new Error(`boom ${SECRET}`))],
    ["a garbled answer", async () => modelReply({ items: "zebra" })],
  ])("%s → 200, degraded, nothing proposed (never a 500)", async (_label, respond) => {
    model.mockImplementation(respond);
    const res = await POST(post(body()));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: [], questions: [], applied: false, degraded: true });
  });

  it("logs counts, latency and outcome — never the text, the quote or a name from it", async () => {
    await POST(post(body()));
    model.mockImplementation(async () => Promise.reject(new Error(SECRET)));
    await POST(post(body()));
    resolvePetLogOwner.mockResolvedValue({ error: "no", status: 403 });
    await POST(post(body()));
    resolvePetLogOwner.mockRejectedValue(new Error(SECRET));
    expect((await POST(post(body()))).status).toBe(500);
    const all = logged();
    expect(all).not.toMatch(/zebra|antirrabica|puse/i);
    expect(all).toContain('"outcome":"ok","items":1,"questions":1');
    expect(all).toContain('"outcome":"model_error"');
    expect(all).toContain('"outcome":"refused_403"');
  });
});

describe("status: voice", () => {
  it("names the provider (never the key) only for someone Quick add is on for", async () => {
    vi.stubEnv("DEEPGRAM_API_KEY", "dg-secret");
    const res = await (await STATUS(get())).json();
    expect(res).toEqual({ enabled: true, voice: true, voiceProvider: "deepgram", maxSeconds: 60, voiceAllowed: true, dailyTakes: 40, speak: false, live: false, voiceAgent: false });
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "8");
    expect(await (await STATUS(get())).json()).toEqual({ enabled: false, voice: false, voiceProvider: null, maxSeconds: 60, voiceAllowed: true, dailyTakes: 40, speak: false, live: false, voiceAgent: false });
  });

  it("says live voice is on with AssemblyAI, and off when SMART_ENTRY_STREAMING=off", async () => {
    vi.stubEnv("ASSEMBLYAI_API_KEY", "aai-secret");
    vi.stubEnv("SMART_ENTRY_STREAMING", "");
    const on = await (await STATUS(get())).json();
    expect(on).toMatchObject({ voice: true, voiceProvider: "assemblyai", live: true });
    expect(JSON.stringify(on)).not.toContain("aai-secret");
    vi.stubEnv("SMART_ENTRY_STREAMING", "off");
    expect(await (await STATUS(get())).json()).toMatchObject({ voice: true, live: false });
  });

  it("says the voice agent is on only once every setting it needs is set", async () => {
    expect(await (await STATUS(get())).json()).toMatchObject({ voiceAgent: false });
    vi.stubEnv("SMART_ENTRY_VOICE_AGENT", "1");
    vi.stubEnv("CARTESIA_API_KEY", "key");
    vi.stubEnv("CARTESIA_AGENT_ID", "agent-12345678");
    vi.stubEnv("CARTESIA_VOICE_ID_ES", "voice-es-123456");
    expect(await (await STATUS(get())).json()).toMatchObject({ voiceAgent: false });
    vi.stubEnv("CARTESIA_AGENT_MODEL", "cartesia-model-1");
    const on = await (await STATUS(get())).json();
    expect(on).toMatchObject({ voiceAgent: true });
    expect(JSON.stringify(on)).not.toContain("key");
  });
});

describe("several pets and guided questions", () => {
  it("petIds: every pet is checked; the model sees their names; items come back with pet_id", async () => {
    // One batched SELECT now covers every petId (PERF, see route.js) instead of one call per pet.
    sql.mockResolvedValueOnce([
      { pet: { id: 3, name: "Mango", species: "dog", birthday: "2020-05-10" } },
      { pet: { id: 4, name: "Luna", species: "cat", birthday: "2021-01-02" } },
    ]);
    model.mockImplementation(async () =>
      modelReply({ items: [{ ...vaccine.items[0], pet: "Luna" }] }),
    );
    const res = await POST(post(body({ petId: undefined, petIds: [3, 4] })));
    expect(res.status).toBe(200);
    expect(resolvePetLogOwner.mock.calls.map((c) => c[1])).toEqual([3, 4]);
    const sent = JSON.parse(model.mock.calls[0][1].body);
    expect(sent.messages[0].content).toContain(`The owner's pets: "Mango" (dog), "Luna" (cat).`);
    const { items } = await res.json();
    expect(items[0].pet_id).toBe(4);
  });

  it("one pet the caller may not log for refuses the whole request, before the model", async () => {
    resolvePetLogOwner.mockResolvedValueOnce({ ownerUserId: 7 }).mockResolvedValueOnce({ error: "Forbidden", status: 403 });
    const res = await POST(post(body({ petId: undefined, petIds: [3, 9] })));
    expect(res.status).toBe(403);
    expect(model).not.toHaveBeenCalled();
  });

  it.each([[[]], [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]], [[3, -1]], [["x"]]])("petIds %j → 400", async (petIds) => {
    expect((await POST(post(body({ petId: undefined, petIds })))).status).toBe(400);
    expect(model).not.toHaveBeenCalled();
  });

  it("topic: only a known key, and the model sees the server's question", async () => {
    expect((await POST(post(body({ topic: "say hello" })))).status).toBe(400);
    const res = await POST(post(body({ topic: "rabies" })));
    expect(res.status).toBe(200);
    const sent = JSON.parse(model.mock.calls[0][1].body);
    expect(sent.messages[0].content).toContain("Has the pet had its rabies vaccine?");
  });
});

describe("behaviour patterns (0194)", () => {
  const behaviourCalls = () =>
    sql.mock.calls.filter(([strings]) => strings.join("?").includes("app_record_behaviour")).map(([, ...v]) => v);

  it("counts one anonymous 'proposed' per item kind, with input, part-of-day hour and platform, never the text", async () => {
    const res = await POST(post(body({ input: "voice", platform: "android" })));
    expect(res.status).toBe(200);
    const calls = behaviourCalls();
    expect(calls).toHaveLength(1);
    const [surface, action, category, input, outcome, hour, platform, count] = calls[0];
    expect([surface, action, category, input, outcome, platform, count]).toEqual(["quick_add", "proposed", "vaccination", "voice", "ok", "android", 1]);
    expect(Number.isInteger(hour) && hour >= 0 && hour <= 23).toBe(true);
    expect(JSON.stringify(calls)).not.toContain("antirrabica");
  });

  it("a degraded answer counts as 'failed'; nothing understood as 'nothing'", async () => {
    model.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
    await POST(post(body()));
    expect(behaviourCalls()[0].slice(0, 5)).toEqual(["quick_add", "failed", null, null, "failed"]);
    sql.mockClear();
    model.mockResolvedValueOnce(modelReply({ items: [] }));
    await POST(post(body()));
    expect(behaviourCalls()[0].slice(0, 5)).toEqual(["quick_add", "nothing", null, null, "empty"]);
  });

  it("a refused request (bad input) is not counted", async () => {
    await POST(post(body({ text: "" })));
    expect(behaviourCalls()).toHaveLength(0);
  });
});
