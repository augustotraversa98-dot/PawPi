// PawPi Sites sitemap: GET /sitemap-sitios.xml lists every live business site (/sitio/<slug>) in Spanish and English,
// with hreflang alternates, so search engines can find the sites (nothing else on www.pawpi.info links to them yet).
// public/robots.txt names it next to the main sitemap.xml. Registered in __create/index.ts after businessSites().
// Only GET/HEAD on this exact path are looked at. A database error answers 503 (crawlers retry) instead of an
// empty list (which would tell them the sites are gone).
import { SITE_URL } from "@/lib/brand/tokens";
import { listLiveSites } from "@/lib/sites/list";

export const SITE_SITEMAP_PATH = "/sitemap-sitios.xml";

const xmlEscape = (value) =>
  String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function lastmod(value) {
  const date = value instanceof Date ? value : value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 10) : null;
}

export function buildSiteSitemap(sites, origin = SITE_URL) {
  const entries = [];
  for (const site of sites) {
    const es = xmlEscape(`${origin}/sitio/${site.slug}`);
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
