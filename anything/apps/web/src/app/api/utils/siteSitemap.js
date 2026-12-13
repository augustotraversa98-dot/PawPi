// PawPi Sites sitemap: GET /sitemap-sitios.xml lists every live business site (/sitio/<slug>) in Spanish and English,
// with hreflang alternates, so search engines can find the sites (nothing else on www.pawpi.info links to them yet).
// public/robots.txt names it next to the main sitemap.xml. Registered in __create/index.ts after businessSites().
// Only GET/HEAD on this exact path are looked at. A database error answers 503 (crawlers retry) instead of an
// empty list (which would tell them the sites are gone).
import { SITE_URL } from "@/lib/brand/tokens";
import { listLiveSites } from "@/lib/sites/list";
import { buildSitemap } from "@/lib/landings/seoFiles";
import { hubPaths } from "./siteHubs.js";

export const SITE_SITEMAP_PATH = "/sitemap-sitios.xml";

const xmlEscape = (value) =>
  String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function lastmod(value) {
  const date = value instanceof Date ? value : value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 10) : null;
}

export function buildSiteSitemap(sites, origin = SITE_URL) {
  const entries = [];
  const pages = [
    // The directory pages first (lib/sites/hubs.js), then each site and its adoptable pets' pages.
    ...(sites.length ? hubPaths() : []).map((path) => ({ path, updated_at: null })),
    ...sites.flatMap((site) => [
    { path: `/sitio/${site.slug}`, updated_at: site.updated_at },
    ...(Array.isArray(site.pet_ids) ? site.pet_ids : [])
      .filter((id) => Number.isInteger(Number(id)) && Number(id) > 0)
      .map((id) => ({ path: `/sitio/${site.slug}/adoptar/${Number(id)}`, updated_at: site.updated_at })),
    ]),
  ];
  for (const site of pages) {
    const es = xmlEscape(`${origin}${site.path}`);
    const en = `${es}?lang=en`;
    const mod = lastmod(site.updated_at);
    for (const loc of [es, en]) {
      entries.push(
        [
          "  <url>",
          `    <loc>${loc}</loc>`,
          mod ? `    <lastmod>${mod}</lastmod>` : null,
          `    <xhtml:link rel="alternate" hreflang="es-AR" href="${es}"/>`,
          `    <xhtml:link rel="alternate" hreflang="en" href="${en}"/>`,
          `    <xhtml:link rel="alternate" hreflang="x-default" href="${es}"/>`,
          "  </url>",
        ]
          .filter(Boolean)
          .join("\n"),
      );
    }
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"',
    '        xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...entries,
    "</urlset>",
    "",
  ].join("\n");
}

export function siteSitemap({ list = listLiveSites, origin = SITE_URL } = {}) {
  return async (c, next) => {
    const method = c.req.method;
    if ((method !== "GET" && method !== "HEAD") || c.req.path !== SITE_SITEMAP_PATH) return next();
    let sites;
    try {
      sites = await list();
    } catch (error) {
      console.error("[siteSitemap] list failed:", error?.message);
      return c.text("Service unavailable", 503, { "Retry-After": "300" });
    }
    return c.body(buildSiteSitemap(sites, origin), 200, {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    });
  };
}

// The main sitemap (/sitemap.xml): built in memory from the same page list as the committed public/sitemap.xml
// (seoFiles.test.js keeps the two identical) and served with an explicit UTF-8 charset, the same headers as
// /sitemap-sitios.xml. The static file went out as bare "application/xml"; Search Console read the business-sites
// sitemap at once but kept showing "Couldn't fetch" for this one, so both now answer the same way.
export const MAIN_SITEMAP_PATH = "/sitemap.xml";

export function mainSitemap({ build = buildSitemap } = {}) {
  let xml;
  return async (c, next) => {
    const method = c.req.method;
    if ((method !== "GET" && method !== "HEAD") || c.req.path !== MAIN_SITEMAP_PATH) return next();
    xml ??= build();
    return c.body(xml, 200, {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    });
  };
}
