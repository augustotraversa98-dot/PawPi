import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// POST /api/providers/[id]/site/assistant — owner|admin, writes nothing. `auth`/`sql` mocked; providerAuth runs its real
// SQL (mocked here). The site loader and the assistant are mocked, so no model call happens.
import { POST } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { loadSiteForProvider } from "@/lib/sites/load";
import { proposeSiteChanges } from "@/lib/sites/assistant";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/lib/sites/load", () => ({ loadSiteForProvider: vi.fn() }));
vi.mock("@/lib/sites/assistant", () => ({ MAX_REQUEST_LENGTH: 1000, proposeSiteChanges: vi.fn() }));

const SESSION = { user: { id: 42 }, expires: "9999999999" };
const PROFILE_ROW = { id: 7, auth_user_id: 42 };
const OWNER = [{ id: 1, provider_id: 100, user_profile_id: 7, status: "active", role: "owner" }];
const PARAMS = { params: { id: "100" } };
const MODEL = { available: true, provider: { name: "Happy Paws" }, site: {}, services: [] };

const req = (body) =>
  new Request("http://localhost/api/providers/100/site/assistant", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const ENV = process.env.ANTHROPIC_API_KEY;
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  sql.mockImplementation(() => Promise.resolve([]));
  process.env.ANTHROPIC_API_KEY = "test-key";
});
afterEach(() => {
  if (ENV === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = ENV;
});

describe("POST site assistant", () => {
  it("401 when signed out", async () => {
    auth.mockResolvedValue(null);
    expect((await POST(req({ message: "hola" }), PARAMS)).status).toBe(401);
  });

  it("400 without a message, before any role check", async () => {
    auth.mockResolvedValue(SESSION);
    expect((await POST(req({ message: "  " }), PARAMS)).status).toBe(400);
    expect(sql).not.toHaveBeenCalled();
  });

  it("400 when the message is too long", async () => {
    auth.mockResolvedValue(SESSION);
    expect((await POST(req({ message: "x".repeat(1001) }), PARAMS)).status).toBe(400);
  });

  it("403 for staff that is not owner or admin, and the model is never called", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([]); // the role filter runs in SQL: a staff member matches no row
    expect((await POST(req({ message: "hola" }), PARAMS)).status).toBe(403);
    expect(proposeSiteChanges).not.toHaveBeenCalled();
  });

  it("503 when no model key is configured", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce(OWNER);
    const res = await POST(req({ message: "hola" }), PARAMS);
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("The website assistant isn't set up yet");
  });

  it("returns the proposal for the owner and writes nothing", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce(OWNER);
    loadSiteForProvider.mockResolvedValue(MODEL);
    proposeSiteChanges.mockResolvedValue({
      reply: "Listo",
      changes: [{ kind: "set_theme", field: "theme", before: "calido", after: "clinico" }],
      notes: [],
      degraded: false,
    });
    const res = await POST(req({ message: "más serio", lang: "es" }), PARAMS);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      reply: "Listo",
      changes: [{ kind: "set_theme", field: "theme", before: "calido", after: "clinico" }],
      notes: [],
    });
    expect(proposeSiteChanges.mock.calls[0][0]).toEqual({ request: "más serio", model: MODEL, lang: "es" });
    expect(proposeSiteChanges.mock.calls[0][1]).toMatchObject({ apiKey: "test-key" });
    const writes = sql.mock.calls.map((c) => (c?.[0] ?? []).join(" ")).filter((q) => /INSERT|UPDATE|DELETE/i.test(q));
    expect(writes).toEqual([]);
  });

  it("flags a degraded answer", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce(OWNER);
    loadSiteForProvider.mockResolvedValue(MODEL);
    proposeSiteChanges.mockResolvedValue({ reply: "", changes: [], notes: [], degraded: true, reason: "model_529" });
    const body = await (await POST(req({ message: "hola" }), PARAMS)).json();
    expect(body).toEqual({ reply: "", changes: [], notes: [], degraded: true });
  });

  it("503 while the sites table is not applied", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce(OWNER);
    loadSiteForProvider.mockResolvedValue({ ...MODEL, available: false });
    expect((await POST(req({ message: "hola" }), PARAMS)).status).toBe(503);
    expect(proposeSiteChanges).not.toHaveBeenCalled();
  });
});
