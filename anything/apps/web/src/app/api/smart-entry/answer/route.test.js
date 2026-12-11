// @vitest-environment node
// POST /api/smart-entry/answer: switch, sign-in, allowlist, key, input and limits before the (stubbed) model; one checked value.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "./route";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null, runWithTx: (_tx, fn) => fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));
vi.mock("@/app/api/utils/rateLimit", () => ({ enforceRateLimit: vi.fn() }));

const today = () => new Date().toISOString().slice(0, 10);
const body = (over = {}) => ({ field: "date_given", question: "¿Cuándo?", text: "zebra hace un rato", locale: "es", timezone: "America/Argentina/Buenos_Aires", today: today(), ...over });
const post = (b) => new Request("http://localhost/api/smart-entry/answer", { method: "POST", body: JSON.stringify(b) });
const reply = (input) => ({ ok: true, status: 200, json: async () => ({ stop_reason: "tool_use", content: [{ type: "tool_use", name: "answer_field", input }] }) });
let model;
let logs;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("SMART_ENTRY_ENABLED", "1");
  vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "7");
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.stubEnv("BUSINESS_IMPORT_MODEL", "");
  model = vi.fn(async () => reply({ understood: true, value: today() }));
  vi.stubGlobal("fetch", model);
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

describe("POST /api/smart-entry/answer", () => {
  it("one small forced tool call on the cheap model → { value }; the answer is never logged", async () => {
    const res = await POST(post(body()));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ value: today() });
    const sent = JSON.parse(model.mock.calls[0][1].body);
    expect(sent.tool_choice).toEqual({ type: "tool", name: "answer_field" });
    expect(sent.max_tokens).toBe(200);
    expect(sent.model).toMatch(/haiku/);
    expect(enforceRateLimit.mock.calls.map((c) => c[0])).toEqual(["smart_entry_answer", "smart_entry_answer_daily", "smart_entry_answer_all_daily"]);
    const logged = logs.flatMap((s) => s.mock.calls).map((a) => a.join(" ")).join("\n");
    expect(logged).not.toContain("zebra");
  });

  it.each([
    ["switch off", () => vi.stubEnv("SMART_ENTRY_ENABLED", ""), 404],
    ["signed out", () => auth.mockResolvedValue(null), 401],
    ["not on the allowlist", () => vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "1"), 403],
    ["no model key", () => vi.stubEnv("ANTHROPIC_API_KEY", ""), 503],
    ["over the limit", () => enforceRateLimit.mockResolvedValue(Response.json({}, { status: 429 })), 429],
  ])("%s → %i and no model call", async (_name, arrange, status) => {
    arrange();
    expect((await POST(post(body()))).status).toBe(status);
    expect(model).not.toHaveBeenCalled();
  });

  it("refuses an unknown field, empty or long text, or a far-off today", async () => {
    for (const b of [body({ field: "password" }), body({ text: "" }), body({ text: "a".repeat(301) }), body({ today: "2020-01-01" })]) {
      expect((await POST(post(b))).status).toBe(400);
    }
    expect(model).not.toHaveBeenCalled();
  });

  it("a value that fails the checks comes back as null", async () => {
    model.mockResolvedValue(reply({ understood: true, value: "2999-01-01" }));
    expect(await (await POST(post(body()))).json()).toEqual({ value: null });
  });
});
