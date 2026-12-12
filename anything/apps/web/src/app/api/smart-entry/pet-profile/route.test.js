// @vitest-environment node
// POST /api/smart-entry/pet-profile: switch, sign-in, allowlist, key, input and limits before the (stubbed) model; only
// checked fields come back.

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
const TEXT = "Es una periquito, se llama Phoebe y pesa 35 gramos";
const body = (over = {}) => ({ text: TEXT, locale: "es", today: today(), ...over });
const post = (b) => new Request("http://localhost/api/smart-entry/pet-profile", { method: "POST", body: JSON.stringify(b) });
const EMPTY = { species: "", name: "", breed: "", birth_date: "", age_years: "", age_months: "", gender: "", weight: "", weight_unit: "", adoption_date: "", notes: "" };
const reply = (input) => ({ ok: true, status: 200, json: async () => ({ stop_reason: "tool_use", content: [{ type: "tool_use", name: "fill_pet_profile", input: { ...EMPTY, ...input } }] }) });
let model;
let logs;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("SMART_ENTRY_ENABLED", "1");
  vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "7");
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.stubEnv("BUSINESS_IMPORT_MODEL", "");
  model = vi.fn(async () => reply({ species: "bird", name: "Phoebe", breed: "periquito", gender: "female", weight: "35", weight_unit: "g" }));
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

describe("POST /api/smart-entry/pet-profile", () => {
  it("one forced tool call on the cheap model → checked fields; the words are never logged", async () => {
    const res = await POST(post(body()));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      fields: { species: "bird", name: "Phoebe", breed: "periquito", gender: "female", weight: 0.035, weight_unit: "kg" },
    });
    const sent = JSON.parse(model.mock.calls[0][1].body);
    expect(sent.tool_choice).toEqual({ type: "tool", name: "fill_pet_profile" });
    expect(sent.model).toMatch(/haiku/);
    expect(enforceRateLimit.mock.calls.map((c) => c[0])).toEqual(["smart_entry_profile", "smart_entry_profile_daily", "smart_entry_profile_all_daily"]);
    const logged = logs.flatMap((s) => s.mock.calls).map((a) => a.join(" ")).join("\n");
    expect(logged).not.toContain("Phoebe");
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

  it("refuses empty or long text, a bad locale, an unknown step, or a far-off today", async () => {
    for (const b of [body({ text: "" }), body({ text: "a".repeat(1501) }), body({ locale: "fr" }), body({ asking: "password" }), body({ today: "2020-01-01" })]) {
      expect((await POST(post(b))).status).toBe(400);
    }
    expect(model).not.toHaveBeenCalled();
  });

  it("a model failure answers empty fields, degraded", async () => {
    model.mockRejectedValue(new Error("down"));
    expect(await (await POST(post(body()))).json()).toEqual({ fields: {}, degraded: true });
  });
});
