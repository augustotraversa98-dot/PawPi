import { langFromSearch } from "@/lib/legal/lang";
import { SITE_URL, appStoreUrl } from "@/lib/brand/tokens";
import { landingBreadcrumb, landingByPath } from "@/lib/landings/pages";

// Server-rendered <head> for the use-case landing pages (components/brand/PublicHead.jsx renders it in
// root.tsx). Unlike the homepage and legal pages, these pages do NOT call useDocumentHead: every tag below
// is in the raw HTML, so crawlers and AI agents that never run our scripts get the title, description,
// canonical, hreflang, social tags and JSON-LD. Pure: unit-tested without a router.

const url = (path, lang) => `${SITE_URL}${path}${lang === "en" ? "?lang=en" : ""}`;

export function buildLandingHead(pathname, search) {
  const page = landingByPath(pathname);
  if (!page) return null;
  const lang = langFromSearch(search);
  const t = page[lang];
  const image = `${SITE_URL}/images/home/og-${lang}.jpg`;

  return {
    title: t.title,
    meta: [
      { name: "description", content: t.description },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "PawPi" },
      { property: "og:title", content: t.title },
      { property: "og:description", content: t.description },
      { property: "og:url", content: url(page.path, lang) },
      { property: "og:locale", content: lang === "en" ? "en_US" : "es_AR" },
      { property: "og:image", content: image },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: t.title },
      { name: "twitter:description", content: t.description },
      { name: "twitter:image", content: image },
    ],
    links: [
      { rel: "canonical", href: url(page.path, lang) },
      { rel: "alternate", hrefLang: "es-AR", href: url(page.path, "es") },
      { rel: "alternate", hrefLang: "en", href: url(page.path, "en") },
      { rel: "alternate", hrefLang: "x-default", href: url(page.path, "es") },
    ],
    jsonLd: buildLandingJsonLd(page, lang),
  };
}

// schema.org WebPage + BreadcrumbList + FAQPage, describing only what the page itself says (the FAQ is
// visible on the page). No ratings, reviews, prices or counts.
export function buildLandingJsonLd(page, lang) {
  const t = page[lang];
  const pageUrl = url(page.path, lang);
  const data = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": `${pageUrl}#webpage`,
        url: pageUrl,
        name: t.title,
        description: t.description,
        inLanguage: lang === "en" ? "en" : "es-AR",
        isPartOf: { "@type": "WebSite", name: "PawPi", url: `${SITE_URL}/` },
        about: {
          "@type": "SoftwareApplication",
          name: "PawPi",
          operatingSystem: "iOS",
          applicationCategory: "LifestyleApplication",
          downloadUrl: appStoreUrl(lang),
        },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: landingBreadcrumb(page, lang).map((crumb, i) => ({
          "@type": "ListItem",
          position: i + 1,
          name: crumb.name,
          item: url(crumb.path, lang),
        })),
      },
      {
        "@type": "FAQPage",
        mainEntity: t.faq.map(({ q, a }) => ({
          "@type": "Question",
          name: q,
          acceptedAnswer: { "@type": "Answer", text: a },
        })),
      },
    ],
  };
  // "<" is escaped so no value can ever close the surrounding <script> element.
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
