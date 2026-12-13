import { describe, it, expect, vi } from "vitest";
vi.mock("@/app/api/utils/sql", () => ({ default: vi.fn() }));
import { areaOf, groupByArea, hubSites, renderHubHtml, renderHubMarkdown } from "./hubs.js";
import { siteHubs } from "@/app/api/utils/siteHubs.js";

const ORIGIN = "https://www.pawpi.info";
const SITES = [
  { slug: "northside-vet", name: "Northside Vet", provider_type: "vet", tagline: "Turnos <rápidos>", address: "Thames 1200, Palermo, CABA", avg_rating: 4.8, review_count: 12, priced_services: 3, in_stock: 0, pets: 0, takes_bookings: true },
  { slug: "huellitas", name: "Huellitas", provider_type: "shelter", tagline: null, address: "Calle 5 123, La Plata, 1900, Argentina", avg_rating: null, review_count: 0, priced_services: 0, in_stock: 0, pets: 4, takes_bookings: false },
  { slug: "jugueton", name: "Juguetón", provider_type: "shop", tagline: null, address: null, avg_rating: null, review_count: 0, priced_services: 0, in_stock: 25, pets: 0, takes_bookings: false },
];

describe("areaOf", () => {
  it("takes the last place name, skipping numbers, postcodes and the country", () => {
    expect(areaOf("Thames 1200, Palermo, CABA")).toBe("CABA");
    expect(areaOf("Calle 5 123, La Plata, 1900, Argentina")).toBe("La Plata");
    expect(areaOf(null)).toBe(null);
    expect(areaOf("")).toBe(null);
  });
});

describe("groupByArea / hubSites", () => {
  it("groups by area with sites without an address last", () => {
    const groups = groupByArea(SITES);
    expect(groups.at(-1)[0]).toBe(null);
    expect(groups.map(([a]) => a)).toContain("CABA");
  });
  it("filters by segment", () => {
    expect(hubSites(SITES, "veterinarias").map((s) => s.slug)).toEqual(["northside-vet"]);
    expect(hubSites(SITES, null)).toHaveLength(3);
  });
});

describe("renderHubHtml", () => {
  const html = renderHubHtml(SITES, { origin: ORIGIN });
  it("links every site, escapes text and has exactly one script (the JSON-LD)", () => {
    for (const s of SITES) expect(html).toContain(`href="/sitio/${s.slug}"`);
    expect(html).toContain("Turnos &lt;rápidos&gt;");
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html).toContain('"@type":"CollectionPage"');
    expect(html).toContain('"numberOfItems":3');
  });
  it("shows live facts: stock, pets, bookings, rating", () => {
    expect(html).toMatch(/25/);
    expect(html).toMatch(/4\.8/);
  });
  it("uses only brand colours and no third-party URLs", () => {
    const allowed = new Set(["#FF6F61", "#3B241B", "#FFF7EF", "#FFFCF8", "#F8EBDD", "#FFD9B3", "#7A6254", "#F0E0D0"]);
    for (const hex of html.match(/#[0-9A-Fa-f]{6}\b/g) ?? []) expect(allowed.has(hex.toUpperCase())).toBe(true);
    expect(html).not.toMatch(/(src|href)="https?:\/\/(?!www\.pawpi\.info)/);
  });
  it("one kind only, in English, with hreflang and the markdown alternate", () => {
    const en = renderHubHtml(SITES, { segment: "refugios", lang: "en", origin: ORIGIN });
    expect(en).toContain('href="/sitio/huellitas?lang=en"');
    expect(en).not.toContain("/sitio/northside-vet");
    expect(en).toContain('hreflang="es-AR" href="https://www.pawpi.info/sitios/refugios"');
    expect(en).toContain('type="text/markdown" href="https://www.pawpi.info/sitios/refugios.md"');
  });
});

describe("renderHubMarkdown", () => {
  it("lists each site with its link and data.json", () => {
    const md = renderHubMarkdown(SITES, { origin: ORIGIN });
    expect(md).toContain("[Northside Vet](https://www.pawpi.info/sitio/northside-vet)");
    expect(md).toContain("https://www.pawpi.info/sitio/huellitas/data.json");
  });
});

function ctx(path, { method = "GET", lang } = {}) {
  const url = `${ORIGIN}${path}${lang ? `?lang=${lang}` : ""}`;
  return {
    req: { method, path, url, raw: new Request(url), query: (k) => new URL(url).searchParams.get(k) ?? undefined },
    body: (b, status, headers) => ({ b, status, headers }),
    text: (b, status, headers) => ({ b, status, headers }),
  };
}

describe("siteHubs route", () => {
  const track = vi.fn();
  const mw = siteHubs({ list: async () => SITES, origin: ORIGIN, track });
  const next = vi.fn(async () => "next");

  it("serves /sitios and /sitios/<tipo>, tracks the slugs shown", async () => {
    const r = await mw(ctx("/sitios/veterinarias"), next);
    expect(r.status).toBe(200);
    expect(r.headers["Content-Type"]).toContain("text/html");
    expect(track).toHaveBeenLastCalledWith(expect.any(Request), { format: "hub", resultSlugs: ["northside-vet"] });
    expect((await mw(ctx("/sitios"), next)).status).toBe(200);
  });
  it("serves markdown", async () => {
    const r = await mw(ctx("/sitios.md"), next);
    expect(r.headers["Content-Type"]).toContain("text/markdown");
    expect(track).toHaveBeenLastCalledWith(expect.any(Request), { format: "hub_md", resultSlugs: ["northside-vet", "huellitas", "jugueton"] });
  });
  it("leaves other paths alone", async () => {
    for (const p of ["/sitios.json", "/sitios/gatos", "/sitio/northside-vet", "/sitios/veterinarias/x"]) {
      expect(await mw(ctx(p), next)).toBe("next");
    }
    expect(await mw(ctx("/sitios", { method: "POST" }), next)).toBe("next");
  });
  it("answers 503 on a database error", async () => {
    const bad = siteHubs({ list: async () => { throw new Error("db"); }, origin: ORIGIN, track: vi.fn() });
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await bad(ctx("/sitios"), next)).status).toBe(503);
    spy.mockRestore();
  });
});
