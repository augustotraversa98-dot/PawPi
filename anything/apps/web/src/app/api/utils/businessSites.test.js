// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { Hono } from "hono";

vi.mock("@/lib/sites/load", () => ({ loadPublicSite: vi.fn() }));
import { businessSites, matchSitePath } from "./businessSites.js";

const MODEL = {
  provider: { id: 1, slug: "northside-vet", name: "Northside", provider_type: "vet", review_count: 0 },
  site: { status: "live", theme: "calido" },
  locations: [],
  services: [{ id: 1, name: "Consulta", price_cents: 100000 }],
  products: [],
  reviews: [],
};

function app(load) {
  const a = new Hono();
  a.use("*", businessSites({ load, slots: async () => new Map(), origin: "https://www.pawpi.info" }));
  a.all("*", (c) => c.text("fallthrough", 404));
  return a;
}

describe("matchSitePath", () => {
  it("matches the site paths only", () => {
    expect(matchSitePath("/sitio/northside-vet")).toEqual({ slug: "northside-vet", kind: "html" });
    expect(matchSitePath("/sitio/northside-vet/")).toEqual({ slug: "northside-vet", kind: "html" });
    expect(matchSitePath("/sitio/northside-vet/index.md")).toEqual({ slug: "northside-vet", kind: "markdown" });
    expect(matchSitePath("/sitio/northside-vet/llms.txt")).toEqual({ slug: "northside-vet", kind: "llms" });
    expect(matchSitePath("/sitio/northside-vet/adoptar/12")).toEqual({ slug: "northside-vet", kind: "pet", petId: 12 });
    expect(matchSitePath("/sitio/northside-vet/adoptar/0")).toBeNull();
    expect(matchSitePath("/sitio/northside-vet/adoptar/x")).toBeNull();
    expect(matchSitePath("/sitio/Bad_Slug")).toBeNull();
    expect(matchSitePath("/sitio")).toBeNull();
    expect(matchSitePath("/api/sitio/x")).toBeNull();
  });
});

describe("businessSites middleware", () => {
  it("serves a live site as server-rendered HTML", async () => {
    const load = vi.fn().mockResolvedValue(MODEL);
    const res = await app(load).request("/sitio/northside-vet");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("link")).toContain("/sitio/northside-vet/index.md");
    const html = await res.text();
    expect(html).toContain("<h1>Northside</h1>");
    expect(load).toHaveBeenCalledWith("northside-vet");
  });

  it("serves markdown on Accept: text/markdown and at index.md", async () => {
    const load = vi.fn().mockResolvedValue(MODEL);
    const a = app(load);
    const viaAccept = await a.request("/sitio/northside-vet", { headers: { accept: "text/markdown" } });
    expect(viaAccept.headers.get("content-type")).toContain("text/markdown");
    const viaPath = await a.request("/sitio/northside-vet/index.md");
    expect(await viaPath.text()).toContain("# Northside");
  });

  it("serves llms.txt", async () => {
    const res = await app(vi.fn().mockResolvedValue(MODEL)).request("/sitio/northside-vet/llms.txt");
    expect(res.headers.get("content-type")).toContain("text/plain");
    expect(await res.text()).toContain("https://www.pawpi.info/sitio/northside-vet/index.md");
  });

  it("falls through when there is no live site, on a load error, and for other methods/paths", async () => {
    expect((await app(vi.fn().mockResolvedValue(null)).request("/sitio/nope")).status).toBe(404);
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await app(vi.fn().mockRejectedValue(new Error("db"))).request("/sitio/x")).status).toBe(404);
    const load = vi.fn();
    expect((await app(load).request("/sitio/x", { method: "POST" })).status).toBe(404);
    expect((await app(load).request("/negocios")).status).toBe(404);
    expect(load).not.toHaveBeenCalled();
  });
});
