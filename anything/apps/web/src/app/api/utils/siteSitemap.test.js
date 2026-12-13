// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { Hono } from "hono";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("@/lib/sites/list", () => ({ listLiveSites: vi.fn() }));
import { MAIN_SITEMAP_PATH, SITE_SITEMAP_PATH, buildSiteSitemap, mainSitemap, siteSitemap } from "./siteSitemap.js";

function app(list) {
  const a = new Hono();
  a.use("*", siteSitemap({ list, origin: "https://www.pawpi.info" }));
  a.all("*", (c) => c.text("fallthrough", 404));
  return a;
}

describe("buildSiteSitemap", () => {
  it("lists each site in Spanish and English with hreflang alternates and lastmod", () => {
    const xml = buildSiteSitemap(
      [{ slug: "northside-vet", updated_at: new Date("2026-12-01T10:00:00Z") }],
      "https://www.pawpi.info",
    );
    expect(xml).toContain("<loc>https://www.pawpi.info/sitio/northside-vet</loc>");
    expect(xml).toContain("<loc>https://www.pawpi.info/sitio/northside-vet?lang=en</loc>");
    // The site (es + en) plus the 7 directory pages (es + en).
    expect(xml.match(/<url>/g)).toHaveLength(16);
    expect(xml).toContain("<loc>https://www.pawpi.info/sitios/veterinarias</loc>");
    expect(xml).toContain("<lastmod>2026-12-01</lastmod>");
    expect(xml).toContain('hreflang="x-default" href="https://www.pawpi.info/sitio/northside-vet"');
  });

  it("is a valid empty urlset when no site is live", () => {
    const xml = buildSiteSitemap([]);
    expect(xml).toContain("<urlset");
    expect(xml).not.toContain("<url>");
  });
});

describe("siteSitemap middleware", () => {
  it("serves the XML at its path", async () => {
    const list = vi.fn().mockResolvedValue([{ slug: "pet-shop", updated_at: null }]);
    const res = await app(list).request(SITE_SITEMAP_PATH);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/xml");
    expect(await res.text()).toContain("/sitio/pet-shop</loc>");
  });

  it("answers 503 (not an empty list) when the database fails", async () => {
    const list = vi.fn().mockRejectedValue(new Error("down"));
    const res = await app(list).request(SITE_SITEMAP_PATH);
    expect(res.status).toBe(503);
  });

  it("leaves every other path and method alone", async () => {
    const list = vi.fn();
    expect((await app(list).request("/sitemap.xml")).status).toBe(404);
    expect((await app(list).request(SITE_SITEMAP_PATH, { method: "POST" })).status).toBe(404);
    expect(list).not.toHaveBeenCalled();
  });

  it("is named in robots.txt", () => {
    const robots = readFileSync(resolve(__dirname, "../../../../public/robots.txt"), "utf8");
    expect(robots).toContain(`Sitemap: https://www.pawpi.info${SITE_SITEMAP_PATH}`);
  });
});

describe("mainSitemap", () => {
  function mainApp() {
    const a = new Hono();
    a.use("*", mainSitemap());
    a.all("*", (c) => c.text("fallthrough", 404));
    return a;
  }

  it("serves the same XML as the committed public/sitemap.xml, with a UTF-8 charset", async () => {
    const res = await mainApp().request(MAIN_SITEMAP_PATH);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/xml; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("public, max-age=3600");
    const committed = readFileSync(resolve(__dirname, "../../../../public/sitemap.xml"), "utf8");
    expect(await res.text()).toBe(committed);
  });

  it("answers HEAD and leaves other paths and methods alone", async () => {
    expect((await mainApp().request(MAIN_SITEMAP_PATH, { method: "HEAD" })).status).toBe(200);
    expect((await mainApp().request("/sitemap.xml.gz")).status).toBe(404);
    expect((await mainApp().request(MAIN_SITEMAP_PATH, { method: "POST" })).status).toBe(404);
  });
});
