import { langFromSearch } from "@/lib/legal/lang";
import { SITE_URL, SUPPORT_EMAIL, appStoreUrl } from "@/lib/brand/tokens";
import { LANDING_UPDATED, landingBreadcrumb, landingByPath } from "@/lib/landings/pages";
import { guideShot, landingShot } from "@/lib/landings/shots";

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

// The publisher, the same on every page: legal name and contact from docs/legal.
export const ORGANIZATION = {
  "@type": "Organization",
  "@id": `${SITE_URL}/#organization`,
  name: "PawPi",
  legalName: "Tanquetats 2022",
  url: `${SITE_URL}/`,
  logo: `${SITE_URL}/favicon.png`,
  email: SUPPORT_EMAIL,
};

// schema.org WebPage + BreadcrumbList + FAQPage + one HowTo per step-by-step guide, describing only what
// the page itself shows (FAQ and guides are visible text). No ratings, reviews, prices or counts.
export function buildLandingJsonLd(page, lang) {
  const t = page[lang];
  const pageUrl = url(page.path, lang);
  const hero = landingShot(page.image, lang);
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
        dateModified: LANDING_UPDATED,
        ...(hero ? { primaryImageOfPage: { "@type": "ImageObject", url: `${SITE_URL}${hero.src}` } } : {}),
        publisher: { "@id": ORGANIZATION["@id"] },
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
      ...(t.guides ?? []).map((guide, i) => ({
        "@type": "HowTo",
        "@id": `${pageUrl}#guia-${i + 1}`,
        name: guide.title,
        inLanguage: lang === "en" ? "en" : "es-AR",
        ...(guideShot(page.slug, i, lang) ? { image: `${SITE_URL}${guideShot(page.slug, i, lang).src}` } : {}),
        step: guide.steps.map((text, n) => ({ "@type": "HowToStep", position: n + 1, text })),
      })),
      ORGANIZATION,
    ],
  };
  // "<" is escaped so no value can ever close the surrounding <script> element.
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
