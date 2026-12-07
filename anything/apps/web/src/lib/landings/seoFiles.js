// Builds public/sitemap.xml and public/llms.txt from the page list, so a new landing page reaches both.
// Run `node scripts/generate-public-seo.mjs` after changing lib/landings/pages.js; seoFiles.test.js fails
// while the committed files differ from what this builds. Leaf module: relative imports only, so the
// script can load it with plain Node.
import { SITE_URL, appStoreUrl } from "../brand/tokens.js";
import { LANDING_GROUPS, LANDING_PAGES, landingBySlug, landingsInGroup } from "./pages.js";

// Home and the legal/support pages, then every landing page.
const STATIC_PATHS = ["/", "/privacy", "/terms", "/eula", "/support"];

export function sitemapPaths() {
  return [...STATIC_PATHS, ...LANDING_PAGES.map((p) => p.path)];
}

function urlEntry(loc, es, en) {
  return [
    "  <url>",
    `    <loc>${loc}</loc>`,
    `    <xhtml:link rel="alternate" hreflang="es-AR" href="${es}"/>`,
    `    <xhtml:link rel="alternate" hreflang="en" href="${en}"/>`,
    `    <xhtml:link rel="alternate" hreflang="x-default" href="${es}"/>`,
    "  </url>",
  ].join("\n");
}

export function buildSitemap() {
  const entries = [];
  for (const path of sitemapPaths()) {
    const es = `${SITE_URL}${path}`;
    const en = `${es}?lang=en`;
    entries.push(urlEntry(es, es, en), urlEntry(en, es, en));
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

// llms.txt (https://llmstxt.org): a plain-markdown map of the site for AI agents. English first, since
// agents answer in many languages; each page links its Spanish original too.
export function buildLlmsTxt() {
  const lines = [
    "# PawPi",
    "",
    "> PawPi is a free iPhone app for dog owners, in Spanish and English: health routines and reminders, vet records and vaccines, a printable QR tag for lost dogs, family and caregiver sharing, a social feed and community, adoption, and a directory of vets, walkers, groomers, daycare, trainers and pet shops. Pet businesses manage their listing, bookings, messages and sales from a web panel at www.pawpi.info.",
    "",
    `Every page below is available in Spanish (es-AR, the default URL) and English (the same URL with ?lang=en). App Store: ${appStoreUrl("en")}`,
    "",
    "Every page below also answers in Markdown (the same URL, requested with the header Accept: text/markdown), for agents that prefer plain text. Businesses that use PawPi can publish their own site at /sitio/<business>, each with its own llms.txt; the live ones are listed in https://www.pawpi.info/sitemap-sitios.xml.",
    "",
  ];
  const about = landingBySlug("que-es-pawpi");
  lines.push(
    "## About",
    "",
    `- [${about.en.menu}](${SITE_URL}${about.path}?lang=en): ${about.en.description} (Spanish: ${SITE_URL}${about.path})`,
    "",
  );
  for (const group of ["owners", "business"]) {
    lines.push(`## ${LANDING_GROUPS[group].en}`, "");
    for (const page of landingsInGroup(group)) {
      const es = `${SITE_URL}${page.path}`;
      lines.push(
        `- [${page.en.menu}](${es}?lang=en): ${page.en.description} (Spanish: ${es})`,
      );
    }
    lines.push("");
  }
  lines.push(
    "## Help and legal",
    "",
    `- [Home](${SITE_URL}/?lang=en): what PawPi is, with app screenshots.`,
    `- [Support](${SITE_URL}/support?lang=en): help and contact (support@pawpi.info).`,
    `- [Privacy policy](${SITE_URL}/privacy?lang=en)`,
    `- [Terms of service](${SITE_URL}/terms?lang=en)`,
    "",
  );
  return lines.join("\n");
}
