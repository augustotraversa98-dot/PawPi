// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { Hono } from "hono";

vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
import { agentDirectory } from "./agentDirectory.js";

const ROW = {
  id: 1, slug: "pet-shop-palermo", name: "Pet Shop Palermo", provider_type: "shop", tagline: "Alimento y accesorios",
  address: "Thames 1000, CABA", lat: "-34.59", lng: "-58.43", distance_km: "1.234", phone: "+54 11 5000-0000",
  whatsapp: null, avg_rating: "4.5", review_count: 2,
  products: [{ name: "Alimento perro 15kg", brand: "Royal Canin", category: "food", price_cents: 4500000, currency: "ARS", in_stock: true, image_url: null }],
  services: [],
};
const MODEL = {
  provider: { id: 1, slug: "pet-shop-palermo", name: "Pet Shop Palermo", provider_type: "shop", review_count: 0 },
  site: { status: "live", theme: "calido" },
  locations: [{ name: "Palermo", address: "Thames 1000", lat: "-34.59", lng: "-58.43", phone: null, hours_json: { mon: "09:00-18:00" } }],
  services: [],
  products: [{ id: 1, name: "Alimento", price_cents: 100000, currency: "ARS", in_stock: false }],
  reviews: [],
};

function app(deps) {
  const a = new Hono();
  a.use("*", agentDirectory({ origin: "https://www.pawpi.info", ...deps }));
  a.all("*", (c) => c.text("fallthrough", 404));
  return a;
}
const mcp = (a, body) => a.request("/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("GET /sitios.json", () => {
  it("returns quotable results with links to each full record", async () => {
    const search = vi.fn().mockResolvedValue([ROW]);
    const res = await app({ search }).request("/sitios.json?q=alimento&in_stock=1&lat=-34.6&lng=-58.4");
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(search).toHaveBeenCalledWith(expect.objectContaining({ q: "alimento", inStock: true, lat: -34.6, lng: -58.4 }));
    const body = await res.json();
    expect(body.count).toBe(1);
    expect(body.results[0]).toMatchObject({
      slug: "pet-shop-palermo",
      url: "https://www.pawpi.info/sitio/pet-shop-palermo",
      data_url: "https://www.pawpi.info/sitio/pet-shop-palermo/data.json",
      distance_km: 1.2,
      rating: { average: 4.5, count: 2 },
      matching_products: [{ name: "Alimento perro 15kg", brand: "Royal Canin", price: 45000, in_stock: true }],
    });
  });

  it("answers 400 for bad input and 503 when the database fails", async () => {
    expect((await app({ search: vi.fn() }).request("/sitios.json?type=zoo")).status).toBe(400);
    const res = await app({ search: vi.fn().mockRejectedValue(new Error("down")) }).request("/sitios.json");
    expect(res.status).toBe(503);
  });
});

describe("free appointments", () => {
  const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  const SLOT = { start: `${day}T12:00:00.000Z`, end: `${day}T12:30:00.000Z` };

  it("keeps only businesses with a free slot that day, with the slots in local time", async () => {
    const other = { ...ROW, id: 2, slug: "busy-vet", name: "Busy Vet" };
    const search = vi.fn().mockResolvedValue([ROW, other]);
    const slots = vi.fn().mockResolvedValue(
      new Map([
        [1, { time_zone: "America/Argentina/Buenos_Aires", slots: [SLOT] }],
        [2, { time_zone: "UTC", slots: [] }],
      ]),
    );
    const res = await app({ search, slots }).request(`/sitios.json?type=vet&free_on=${day}&at_time=09:00`);
    const body = await res.json();
    expect(slots).toHaveBeenCalledWith([ROW, other], { dates: [day], part: "any", atMinute: 540 });
    expect(body.results.map((r) => r.slug)).toEqual(["pet-shop-palermo"]);
    expect(body.results[0].free_appointments).toEqual({
      time_zone: "America/Argentina/Buenos_Aires",
      slots: [{ ...SLOT, local_date: day, local_time: "09:00", weekday: expect.stringMatching(/^[a-z]{3}$/) }],
      more: false,
    });
  });

  it("does not look up slots without free_on", async () => {
    const slots = vi.fn();
    const res = await app({ search: vi.fn().mockResolvedValue([ROW]), slots }).request("/sitios.json");
    expect(slots).not.toHaveBeenCalled();
    expect((await res.json()).results[0].free_appointments).toBeUndefined();
  });
});

describe("GET /openapi.json", () => {
  it("serves the OpenAPI document", async () => {
    const res = await app({}).request("/openapi.json");
    const body = await res.json();
    expect(body.openapi).toBe("3.1.0");
    expect(Object.keys(body.paths)).toEqual(["/sitios.json", "/sitio/{slug}/data.json"]);
  });
});

describe("/mcp", () => {
  it("initializes, lists tools and searches over POST", async () => {
    const a = app({ search: vi.fn().mockResolvedValue([ROW]) });
    const init = await (await mcp(a, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })).json();
    expect(init.result.serverInfo.name).toBe("pawpi-businesses");
    const note = await mcp(a, { jsonrpc: "2.0", method: "notifications/initialized" });
    expect(note.status).toBe(202);
    const found = await (
      await mcp(a, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "search_pet_businesses", arguments: { query: "alimento" } } })
    ).json();
    expect(found.result.structuredContent.results[0].slug).toBe("pet-shop-palermo");
  });

  it("gets one business, never claiming a product is out of stock", async () => {
    const load = vi.fn().mockResolvedValue(MODEL);
    const slots = vi.fn().mockResolvedValue(new Map([[1, { time_zone: "UTC", slots: [] }]]));
    const res = await (
      await mcp(app({ load, slots }), { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_pet_business", arguments: { slug: "pet-shop-palermo" } } })
    ).json();
    const biz = res.result.structuredContent;
    expect(load).toHaveBeenCalledWith("pet-shop-palermo");
    expect(biz.locations[0].opening_hours).toEqual([{ day: "mon", ranges: [{ opens: "09:00", closes: "18:00" }] }]);
    expect(biz.products[0].in_stock).toBeNull();
    expect(biz.schema_org["@type"]).toBe("PetStore");
    expect(biz.free_appointments).toEqual({ days: 7, time_zone: "UTC", slots: [], more: false });
  });

  it("does not load an invalid slug", async () => {
    const load = vi.fn();
    const res = await (
      await mcp(app({ load }), { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "get_pet_business", arguments: { slug: "../etc" } } })
    ).json();
    expect(load).not.toHaveBeenCalled();
    expect(res.result.isError).toBe(true);
  });

  it("refuses GET, bad JSON and huge bodies; answers CORS preflight", async () => {
    const a = app({});
    expect((await a.request("/mcp")).status).toBe(405);
    expect((await a.request("/mcp", { method: "POST", body: "{nope" })).status).toBe(400);
    expect((await a.request("/mcp", { method: "POST", body: "x".repeat(70000) })).status).toBe(413);
    const pre = await a.request("/mcp", { method: "OPTIONS" });
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-methods")).toContain("POST");
  });
});

it("leaves every other path alone", async () => {
  const a = app({});
  for (const path of ["/sitios", "/mcp/x", "/api/mcp", "/openapi.yaml"]) {
    expect(await (await a.request(path)).text()).toBe("fallthrough");
  }
  expect(await (await a.request("/sitios.json", { method: "POST" })).text()).toBe("fallthrough");
});
