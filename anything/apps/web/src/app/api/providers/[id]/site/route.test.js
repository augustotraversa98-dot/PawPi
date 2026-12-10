import { describe, it, expect, vi, beforeEach } from "vitest";

// /api/providers/[id]/site — GET (any staff) + PATCH (owner|admin). `auth`/`sql` mocked; the providerAuth helper
// runs its real SQL (mocked here), like storefront-layout/route.test.js. The site loader is mocked.
import { GET, PATCH } from "./route";
import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { loadSiteForProvider } from "@/lib/sites/load";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn(), getActiveTx: () => null }));
vi.mock("@/lib/sites/load", () => ({ loadSiteForProvider: vi.fn() }));

const SESSION = { user: { id: 42 }, expires: "9999999999" };
const PROFILE_ROW = { id: 7, auth_user_id: 42 };
const OWNER = [{ id: 1, provider_id: 100, user_profile_id: 7, status: "active", role: "owner" }];
const PARAMS = { params: { id: "100" } };
const MODEL = {
  available: true,
  exists: true,
  provider: { id: 100, slug: "northside-vet", status: "published", review_count: 3, logo_url: "x", cover_image_url: null, bio: "b" },
  site: { status: "draft", theme: "calido", tagline: null, about: null, whatsapp: null, published_at: null },
  locations: [{}],
  services: [{}, {}],
  products: [],
  reviews: [],
};

const allText = () => sql.mock.calls.map((c) => (c?.[0] ?? []).join(" ")).join(" | ");
const req = (method, body) =>
  new Request("http://localhost/api/providers/100/site", {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  sql.mockImplementation(() => Promise.resolve([]));
});

describe("GET site", () => {
  it("401 when unauthenticated", async () => {
    auth.mockResolvedValue(null);
    expect((await GET(req("GET"), PARAMS)).status).toBe(401);
  });

  it("returns the summary for staff", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce(OWNER);
    loadSiteForProvider.mockResolvedValue(MODEL);
    const res = await GET(req("GET"), PARAMS);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.url).toBe("https://www.pawpi.info/sitio/northside-vet");
    expect(body.counts).toMatchObject({ services: 2, products: 0, reviews: 3, locations: 1, hasLogo: true, hasCover: false });
  });
});

describe("PATCH site", () => {
  it("403 for a non-admin (no membership)", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([]);
    expect((await PATCH(req("PATCH", { theme: "clinico" }), PARAMS)).status).toBe(403);
    expect(allText()).not.toContain("provider_sites");
  });

  it("422 on invalid input", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce(OWNER);
    const res = await PATCH(req("PATCH", { theme: "neon" }), PARAMS);
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe("Unknown theme");
  });

  it("409 going live while the business profile is a draft", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce(OWNER).mockResolvedValueOnce([{ status: "draft" }]);
    const res = await PATCH(req("PATCH", { status: "live" }), PARAMS);
    expect(res.status).toBe(409);
    expect(allText()).not.toContain("INSERT INTO provider_sites");
  });

  it("upserts the changes and returns the new summary", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce(OWNER).mockResolvedValueOnce([]);
    loadSiteForProvider.mockResolvedValue({ ...MODEL, site: { ...MODEL.site, theme: "clinico" } });
    const res = await PATCH(req("PATCH", { theme: "clinico" }), PARAMS);
    expect(res.status).toBe(200);
    expect(allText()).toContain("INSERT INTO provider_sites");
    expect(allText()).toContain("ON CONFLICT (provider_id) DO UPDATE");
    expect((await res.json()).site.theme).toBe("clinico");
  });

  it("503 while the table is not applied", async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PROFILE_ROW])
      .mockResolvedValueOnce(OWNER)
      .mockRejectedValueOnce(Object.assign(new Error("relation does not exist"), { code: "42P01" }));
    expect((await PATCH(req("PATCH", { theme: "clinico" }), PARAMS)).status).toBe(503);
  });
  it("saves the business's own colour", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce(OWNER).mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    loadSiteForProvider.mockResolvedValue({ ...MODEL, site: { ...MODEL.site, brand_color: "#1a7f5a" } });
    const res = await PATCH(req("PATCH", { brand_color: "#1A7F5A" }), PARAMS);
    expect(res.status).toBe(200);
    expect(allText()).toContain("SET brand_color");
    const updateCall = sql.mock.calls.find((c) => (c?.[0] ?? []).join(" ").includes("SET brand_color"));
    expect(updateCall).toContain("#1a7f5a");
    const body = await res.json();
    expect(body.site.brand_color).toBe("#1a7f5a");
    expect(body.brand_color_unavailable).toBeUndefined();
  });

  it("saves the rest and flags the colour while 0193 is not applied", async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PROFILE_ROW])
      .mockResolvedValueOnce(OWNER)
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(Object.assign(new Error("column does not exist"), { code: "42703" }));
    loadSiteForProvider.mockResolvedValue(MODEL);
    const res = await PATCH(req("PATCH", { tagline: "Hola", brand_color: "#1a7f5a" }), PARAMS);
    expect(res.status).toBe(200);
    expect((await res.json()).brand_color_unavailable).toBe(true);
  });

  it("422 on a colour that is not a hex colour", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce(OWNER);
    expect((await PATCH(req("PATCH", { brand_color: "red; background:url(x)" }), PARAMS)).status).toBe(422);
  });
});
