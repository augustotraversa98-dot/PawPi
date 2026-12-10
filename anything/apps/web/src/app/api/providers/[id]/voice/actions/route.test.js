import { describe, it, expect, vi, beforeEach } from "vitest";

// POST /api/providers/[id]/voice/actions — PROPOSED panel actions from what someone at the business said.
// Proves: any active staff may ask, 503 without the key, rate limits before the model call, bad bodies refused before
// any of that, and the route writes nothing (sql only resolves the user).

import { POST } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { anthropicConfig } from "@/app/api/utils/enrichment/config";
import { proposePanelActions } from "@/app/api/utils/enrichment/panelVoice";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
vi.mock("@/app/api/utils/providerAuth", () => {
  class ProviderAuthError extends Error {
    constructor(m) {
      super(m);
      this.name = "ProviderAuthError";
      this.status = 403;
    }
  }
  return { requireProviderRole: vi.fn(), ProviderAuthError, ALL_PROVIDER_ROLES: ["owner", "admin", "staff", "vet"] };
});
vi.mock("@/app/api/utils/rateLimit", () => ({ enforceRateLimit: vi.fn() }));
vi.mock("@/app/api/utils/enrichment/config", () => ({ anthropicConfig: vi.fn() }));
vi.mock("@/app/api/utils/enrichment/panelVoice", async (orig) => {
  const real = await orig();
  return { ...real, proposePanelActions: vi.fn() };
});

const PARAMS = { params: { id: "100" } };
const req = (body) =>
  new Request("http://localhost/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const OK = { text: "Abrimos los sábados de 9 a 13", today: "2026-12-10", locale: "es" };

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  auth.mockResolvedValue({ user: { id: 42 } });
  sql.mockResolvedValue([{ id: 7 }]);
  requireProviderRole.mockResolvedValue({ role: "vet" });
  enforceRateLimit.mockResolvedValue(null);
  anthropicConfig.mockReturnValue({ apiKey: "k", model: "m" });
  proposePanelActions.mockResolvedValue({
    actions: [{ type: "add_weekly_hours", weekday: 5, start: "09:00", end: "13:00" }],
    degraded: false,
  });
});

describe("POST voice/actions", () => {
  it("proposes actions for any active staff; writes nothing", async () => {
    const res = await POST(req(OK), PARAMS);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ applied: false, degraded: false, actions: [{ type: "add_weekly_hours" }] });
    expect(requireProviderRole).toHaveBeenCalledWith("100", 7, ALL_PROVIDER_ROLES);
    expect(proposePanelActions).toHaveBeenCalledWith({ text: OK.text, today: OK.today, locale: "es" });
    for (const call of sql.mock.calls) expect(call[0].join(" ")).not.toMatch(/INSERT|UPDATE|DELETE/i);
  });

  it("refuses a missing text or day before signing in or calling the model", async () => {
    for (const body of [{ today: OK.today }, { text: "  ", today: OK.today }, { text: "x", today: "tomorrow" }, { text: "x".repeat(4001), today: OK.today }]) {
      const res = await POST(req(body), PARAMS);
      expect(res.status).toBe(400);
    }
    expect(auth).not.toHaveBeenCalled();
    expect(proposePanelActions).not.toHaveBeenCalled();
  });

  it("401 signed out, 403 not staff of this business", async () => {
    auth.mockResolvedValueOnce(null);
    expect((await POST(req(OK), PARAMS)).status).toBe(401);
    const { ProviderAuthError } = await import("@/app/api/utils/providerAuth");
    requireProviderRole.mockRejectedValueOnce(new ProviderAuthError("Not authorized for this provider"));
    expect((await POST(req(OK), PARAMS)).status).toBe(403);
    expect(proposePanelActions).not.toHaveBeenCalled();
  });

  it("503 without the key; 429 before any model call", async () => {
    anthropicConfig.mockReturnValueOnce(null);
    const res = await POST(req(OK), PARAMS);
    expect(res.status).toBe(503);
    expect((await res.json()).code).toBe("not_configured");

    enforceRateLimit.mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce(Response.json({}, { status: 429 }));
    expect((await POST(req(OK), PARAMS)).status).toBe(429);
    expect(enforceRateLimit.mock.calls.map((c) => c[0])).toEqual(
      expect.arrayContaining(["panel_voice", "panel_voice_daily", "panel_voice_all_daily"]),
    );
    expect(proposePanelActions).not.toHaveBeenCalled();
  });
});
