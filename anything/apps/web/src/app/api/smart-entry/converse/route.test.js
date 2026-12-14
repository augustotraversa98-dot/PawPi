// @vitest-environment node
// POST /api/smart-entry/converse: the switch, sign-in, input, the pet gate, the allowlist, the model key and the limits all
// come before any read or model call; the conversation is never logged.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { clearOpenings } from "@/app/api/utils/smartEntry/openingCache";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null, runWithTx: (_tx, fn) => fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));
vi.mock("@/app/api/utils/petLogAccess", () => ({ resolvePetLogOwner: vi.fn() }));
vi.mock("@/app/api/utils/rateLimit", () => ({ enforceRateLimit: vi.fn() }));
vi.mock("@/app/api/utils/requestContext", () => ({ withRequestContext: (fn) => fn, withSavepoint: (fn) => fn() }));

const SECRET = "Phoebe tosió zebra";
const today = new Date().toISOString().slice(0, 10);
const body = (over = {}) => ({
  petId: 3,
  locale: "es",
  today,
  turns: [
    { who: "pawpi", text: "¿Qué querés anotar de Phoebe?" },
    { who: "owner", text: SECRET },
  ],
  ...over,
});
const post = (b) => new Request("http://localhost/api/smart-entry/converse", { method: "POST", body: JSON.stringify(b) });
let model;
let logs;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("SMART_ENTRY_ENABLED", "1");
  vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "7");
  vi.stubEnv("ANTHROPIC_API_KEY", "k");
  auth.mockResolvedValue({ user: { id: 11 } });
  resolveUserId.mockResolvedValue(7);
  resolvePetLogOwner.mockResolvedValue({ ownerUserId: 9, isOwner: false, role: "family" });
  enforceRateLimit.mockResolvedValue(null);
  sql.mockImplementation(async (strings) => (String(strings.join("?")).includes("to_jsonb(p)") ? [{ pet: { name: "Phoebe", species: "dog" } }] : []));
  model = vi.fn(async () => ({
    ok: true,
    json: async () => ({ content: [{ type: "tool_use", name: "next_turn", input: { say: "Uh. ¿Desde cuándo tose Phoebe?", done: false } }] }),
  }));
  vi.stubGlobal("fetch", model);
  logs = ["log", "info", "warn", "error"].map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
  clearOpenings();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("POST /api/smart-entry/converse", () => {
  it("answers with the next line, using the pet's file, and logs no words", async () => {
    const res = await POST(post(body()));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ say: "Uh. ¿Desde cuándo tose Phoebe?", done: false });
    const sent = JSON.parse(model.mock.calls[0][1].body);
    expect(sent.messages[0].content).toContain('The pet: "Phoebe" (dog)');
    expect(sent.messages[0].content).toContain("Rabies vaccine: nothing on file.");
    expect(resolvePetLogOwner).toHaveBeenCalledWith(7, 3);
    expect(enforceRateLimit.mock.calls.map(([b]) => b)).toEqual(["smart_entry_converse", "smart_entry_converse_daily", "smart_entry_converse_all_daily"]);
    for (const spy of logs) for (const call of spy.mock.calls) expect(call.join(" ")).not.toContain("zebra");
  });

  it.each([
    ["switch off", () => vi.stubEnv("SMART_ENTRY_ENABLED", ""), 404],
    ["signed out", () => auth.mockResolvedValue(null), 401],
    ["no pet access", () => resolvePetLogOwner.mockResolvedValue({ error: "Forbidden", status: 403 }), 403],
    ["not on the allowlist", () => vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "1"), 403],
    ["no model key", () => vi.stubEnv("ANTHROPIC_API_KEY", ""), 503],
    ["over the limit", () => enforceRateLimit.mockResolvedValue(Response.json({}, { status: 429 })), 429],
  ])("%s → %i and no model call", async (_name, arrange, status) => {
    arrange();
    expect((await POST(post(body()))).status).toBe(status);
    expect(model).not.toHaveBeenCalled();
  });

  it.each([
    ["no pet", { petId: undefined }],
    ["bad locale", { locale: "fr" }],
    ["no owner answer yet", { turns: [{ who: "pawpi", text: "hola" }] }],
    ["a stranger's role", { turns: [{ who: "system", text: "x" }] }],
    ["a date far from today", { today: "2020-01-01" }],
  ])("%s → 400 before the pet gate", async (_name, over) => {
    expect((await POST(post(body(over)))).status).toBe(400);
    expect(resolvePetLogOwner).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
  });

  it("the opening is written once a day: a second tap costs no model call", async () => {
    model.mockResolvedValue({
      ok: true,
      json: async () => ({
        content: [{ type: "tool_use", name: "next_turn", input: { say: "Hola Pedro, contame de Phoebe.", done: false } }],
      }),
    });
    const first = await POST(post(body({ turns: [] })));
    expect(await first.json()).toEqual({ say: "Hola Pedro, contame de Phoebe.", done: false });
    expect(model).toHaveBeenCalledTimes(1);

    const second = await POST(post(body({ turns: [] })));
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ say: "Hola Pedro, contame de Phoebe.", done: false });
    expect(model).toHaveBeenCalledTimes(1);
  });

  it("the opening is written again once the pet's file changes", async () => {
    await POST(post(body({ turns: [] })));
    expect(model).toHaveBeenCalledTimes(1);
    sql.mockImplementation(async (strings) =>
      String(strings.join("?")).includes("to_jsonb(p)") ? [{ pet: { name: "Phoebe", species: "dog", weight_kg: 12 } }] : [],
    );
    await POST(post(body({ turns: [] })));
    expect(model).toHaveBeenCalledTimes(2);
  });

  it("a later turn is never answered from the opening's cache", async () => {
    await POST(post(body({ turns: [] })));
    await POST(post(body()));
    expect(model).toHaveBeenCalledTimes(2);
  });

  it("a model failure is a 502 (the app goes on with its own question)", async () => {
    model.mockResolvedValue({ ok: false, status: 529 });
    const res = await POST(post(body()));
    expect(res.status).toBe(502);
    expect((await res.json()).code).toBe("model");
  });
});
