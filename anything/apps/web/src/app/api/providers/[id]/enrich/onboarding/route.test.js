import { describe, it, expect, vi, beforeEach } from "vitest";

// POST /api/providers/[id]/enrich/onboarding — a PROPOSED business profile from a website or the owner's words.
// Proves: owner|admin gate, 503 without the key, rate limits before any fetch/model call, a refused address is a 422 (not a
// fetch), and the route writes nothing (sql only resolves the user).

import { POST } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { requireProviderRole } from "@/app/api/utils/providerAuth";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { anthropicConfig } from "@/app/api/utils/enrichment/config";
import { proposeBusinessDraft } from "@/app/api/utils/enrichment/businessDraft";
import { fetchPublicPage, PublicFetchError } from "@/app/api/utils/enrichment/publicFetch";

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
  return { requireProviderRole: vi.fn(), ProviderAuthError };
});
vi.mock("@/app/api/utils/rateLimit", () => ({ enforceRateLimit: vi.fn() }));
vi.mock("@/app/api/utils/enrichment/config", () => ({ anthropicConfig: vi.fn() }));
vi.mock("@/app/api/utils/enrichment/businessDraft", async (orig) => {
  const real = await orig();
  return { ...real, proposeBusinessDraft: vi.fn() };
});
vi.mock("@/app/api/utils/enrichment/publicFetch", async (orig) => {
  const real = await orig();
  return { ...real, fetchPublicPage: vi.fn() };
});

const PARAMS = { params: { id: "100" } };
const req = (body) =>
  new Request("http://localhost/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const DRAFT = {
  name: "Pelu", description: null, phone: null, email: null, address: null, instagram_url: null, facebook_url: null,
  currency: null, hours: [{ weekday: 0, start: "09:00", end: "18:00" }], services: [{ name: "Baño", price: 15000 }], products: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  auth.mockResolvedValue({ user: { id: 42 } });
  sql.mockResolvedValue([{ id: 7 }]);
  requireProviderRole.mockResolvedValue({ role: "owner" });
  enforceRateLimit.mockResolvedValue(null);
  anthropicConfig.mockReturnValue({ apiKey: "k", model: "m" });
  proposeBusinessDraft.mockResolvedValue({ draft: DRAFT, degraded: false });
});

describe("POST enrich/onboarding", () => {
  it("speech → a proposed draft; nothing written", async () => {
    const res = await POST(req({ source: "speech", text: "Bañamos perros de lunes a viernes de 9 a 18" }), PARAMS);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toMatchObject({ found: true, applied: false, degraded: false });
    expect(data.draft.services).toHaveLength(1);
    expect(proposeBusinessDraft).toHaveBeenCalledWith(expect.objectContaining({ kind: "speech" }));
    for (const call of sql.mock.calls) expect(call[0].join(" ")).not.toMatch(/INSERT|UPDATE|DELETE/i);
  });

  it("website → reads the page and proposes from its text", async () => {
    fetchPublicPage.mockResolvedValue({ url: "https://pelu.example.com/", html: "<p>Baño $15.000</p>" });
    const res = await POST(req({ source: "website", url: "pelu.example.com" }), PARAMS);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.pages).toEqual(["https://pelu.example.com/"]);
    expect(proposeBusinessDraft.mock.calls[0][0].text).toContain("Baño $15.000");
  });

  it("a refused address → 422 website_blocked", async () => {
    fetchPublicPage.mockRejectedValue(new PublicFetchError("private_address"));
    const res = await POST(req({ source: "website", url: "https://evil.example.com" }), PARAMS);
    expect(res.status).toBe(422);
    expect((await res.json()).code).toBe("website_blocked");
    expect(proposeBusinessDraft).not.toHaveBeenCalled();
  });

  it("an unreachable site → 422 website_unreachable", async () => {
    fetchPublicPage.mockRejectedValue(new PublicFetchError("timeout"));
    const res = await POST(req({ source: "website", url: "https://slow.example.com" }), PARAMS);
    expect((await res.json()).code).toBe("website_unreachable");
  });

  it("not an owner/admin → 403, no fetch or model call", async () => {
    const { ProviderAuthError } = await import("@/app/api/utils/providerAuth");
    requireProviderRole.mockRejectedValue(new ProviderAuthError("Not authorized for this provider"));
    const res = await POST(req({ source: "website", url: "https://x.example.com" }), PARAMS);
    expect(res.status).toBe(403);
    expect(fetchPublicPage).not.toHaveBeenCalled();
    expect(proposeBusinessDraft).not.toHaveBeenCalled();
  });

  it("no key → 503", async () => {
    anthropicConfig.mockReturnValue(null);
    const res = await POST(req({ source: "text", text: "hola" }), PARAMS);
    expect(res.status).toBe(503);
  });

  it("rate limited → the 429 comes back before any fetch", async () => {
    enforceRateLimit.mockResolvedValueOnce(Response.json({ code: "rate_limited" }, { status: 429 }));
    const res = await POST(req({ source: "website", url: "https://x.example.com" }), PARAMS);
    expect(res.status).toBe(429);
    expect(fetchPublicPage).not.toHaveBeenCalled();
  });

  it.each([
    [{ source: "nope" }, "bad_source"],
    [{ source: "website" }, "url_required"],
    [{ source: "text", text: "  " }, "text_required"],
    [{ source: "text", text: "x".repeat(20001) }, "text_required"],
  ])("bad body %j → 400 %s", async (body, code) => {
    const res = await POST(req(body), PARAMS);
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe(code);
  });

  it("unauthenticated → 401", async () => {
    auth.mockResolvedValue(null);
    const res = await POST(req({ source: "text", text: "hola" }), PARAMS);
    expect(res.status).toBe(401);
  });
});
