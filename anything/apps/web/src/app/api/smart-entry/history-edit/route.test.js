// @vitest-environment node
// POST /api/smart-entry/history-edit: the switch first, then sign-in, access, key and limit, and only then the model. It
// proposes changes to entries already logged and writes nothing; the text is never logged.

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { POST } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/currentUser", () => ({ resolveUserId: vi.fn() }));
vi.mock("@/app/api/utils/petLogAccess", () => ({ resolvePetLogOwner: vi.fn() }));
vi.mock("@/app/api/utils/rateLimit", () => ({ enforceRateLimit: vi.fn() }));

const SECRET = "agregá a la cena de ayer que zebra comió muy rápido";
const today = () => new Date().toISOString().slice(0, 10);
const body = (over = {}) => ({ petId: 3, text: SECRET, locale: "es", timezone: "America/Argentina/Buenos_Aires", today: today(), ...over });
const post = (payload) =>
  new Request("http://localhost/api/smart-entry/history-edit", { method: "POST", body: JSON.stringify(payload) });

const dinner = { id: 41, pet_id: 3, owner_user_id: 7, logged_at: new Date(Date.now() - 20 * 3600 * 1000), meal_type: "dinner", notes: null };
const modelReply = (input) => ({
  ok: true,
  status: 200,
  json: async () => ({ stop_reason: "tool_use", content: [{ type: "tool_use", name: "propose_history_edits", input }] }),
});

let model;
let logs;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("SMART_ENTRY_ENABLED", "1");
  vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "7");
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  model = vi.fn(async () =>
    modelReply({ edits: [{ entry: "E1", action: "add_note", note: "zebra comió muy rápido", source_quote: SECRET }], question: "" }),
  );
  vi.stubGlobal("fetch", model);
  logs = ["log", "info", "warn", "error", "debug"].map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
  auth.mockResolvedValue({ user: { id: 11 } });
  resolveUserId.mockResolvedValue(7);
  resolvePetLogOwner.mockResolvedValue({ ownerUserId: 7, isOwner: true, role: "owner" });
  enforceRateLimit.mockResolvedValue(null);
  // The 8 history queries: only the food table has a row.
  let call = 0;
  sql.mockImplementation(async () => (call++ === 0 ? [dinner] : []));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const logged = () => logs.flatMap((spy) => spy.mock.calls).map((args) => args.map(String).join(" ")).join("\n");

describe("POST /api/smart-entry/history-edit", () => {
  it("switch off: 404 { disabled: true } before anything else", async () => {
    vi.stubEnv("SMART_ENTRY_ENABLED", "");
    const res = await POST(post(body()));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ disabled: true });
    for (const heavy of [auth, sql, resolvePetLogOwner, enforceRateLimit, model]) expect(heavy).not.toHaveBeenCalled();
  });

  it("signed out 401; bad input 400; no model call", async () => {
    auth.mockResolvedValueOnce(null);
    expect((await POST(post(body()))).status).toBe(401);
    expect((await POST(post(body({ text: "  " })))).status).toBe(400);
    expect((await POST(post(body({ locale: "fr" })))).status).toBe(400);
    expect((await POST(post(body({ timezone: "Mars/Base" })))).status).toBe(400);
    expect((await POST(post(body({ petId: "x" })))).status).toBe(400);
    expect(model).not.toHaveBeenCalled();
  });

  it("someone who may not change the dog's notes (caregiver, viewer, stranger) gets the gate's 403 and no model call", async () => {
    resolvePetLogOwner.mockResolvedValue({ error: "Pet not found or access denied", status: 403 });
    expect((await POST(post(body()))).status).toBe(403);
    expect(model).not.toHaveBeenCalled();
    expect(sql).not.toHaveBeenCalled();
  });

  it("not on the allowlist 403; no key 503; rate limited 429; each before the model", async () => {
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "1");
    expect((await POST(post(body()))).status).toBe(403);
    vi.stubEnv("SMART_ENTRY_ALLOWED_USERS", "7");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect((await POST(post(body()))).status).toBe(503);
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    enforceRateLimit.mockResolvedValueOnce(Response.json({ error: "slow down" }, { status: 429 }));
    expect((await POST(post(body()))).status).toBe(429);
    expect(model).not.toHaveBeenCalled();
  });

  it("proposes the change on the dog's own entry, writes nothing, and never logs the words", async () => {
    const res = await POST(post(body()));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.applied).toBe(false);
    expect(data.edits).toEqual([
      expect.objectContaining({ type: "food", id: 41, action: "add_note", note: "zebra comió muy rápido", previous: null }),
    ]);
    // Only the 8 reads of the history: no UPDATE, INSERT or DELETE.
    expect(sql).toHaveBeenCalledTimes(8);
    const statements = sql.mock.calls.map((args) => args[0].join("?")).join("\n");
    expect(statements).not.toMatch(/\b(UPDATE|INSERT|DELETE)\b/i);
    // The history is read for the gate's household anchor only.
    expect(sql.mock.calls.every((args) => args.slice(1).includes(7))).toBe(true);
    expect(model).toHaveBeenCalledTimes(1);
    expect(logged()).not.toMatch(/zebra/);
  });

  it("a model failure fails soft: 200 { edits: [], degraded: true }", async () => {
    model.mockResolvedValue({ ok: false, status: 529 });
    const res = await POST(post(body()));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ edits: [], degraded: true });
  });
});
