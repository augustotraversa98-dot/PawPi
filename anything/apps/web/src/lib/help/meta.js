import { langFromSearch } from "@/lib/legal/lang";
import { SITE_URL } from "@/lib/brand/tokens";
import { ORGANIZATION } from "@/lib/landings/meta";
import {
  HELP_ARTICLES,
  HELP_INDEX,
  HELP_PATH,
  HELP_UPDATED,
  helpBreadcrumb,
  helpByPath,
} from "@/lib/help/articles";

// Server-rendered <head> for the business help center (index + one page per guide), the same shape as the
// landing pages' (lib/landings/meta.js): title, description, canonical, hreflang, social tags and JSON-LD all in
// the raw HTML, so crawlers and AI agents that never run our scripts read them. Pure: unit-tested without a router.

const url = (path, lang) => `${SITE_URL}${path}${lang === "en" ? "?lang=en" : ""}`;
const inLanguage = (lang) => (lang === "en" ? "en" : "es-AR");

export function buildHelpHead(pathname, search) {
  const found = helpByPath(pathname);
  if (!found) return null;
  const lang = langFromSearch(search);
  const article = found.kind === "article" ? found.article : null;
  const path = article ? article.path : HELP_PATH;
  const t = article ? article[lang] : HELP_INDEX[lang];
  const title = article ? `${t.title} | PawPi` : t.title;
  const image = `${SITE_URL}/images/home/og-${lang}.jpg`;

  return {
    title,
    meta: [
      { name: "description", content: t.description },
      { property: "og:type", content: article ? "article" : "website" },
      { property: "og:site_name", content: "PawPi" },
      { property: "og:title", content: title },
      { property: "og:description", content: t.description },
      { property: "og:url", content: url(path, lang) },
      { property: "og:locale", content: lang === "en" ? "en_US" : "es_AR" },
      { property: "og:image", content: image },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: title },
      { name: "twitter:description", content: t.description },
      { name: "twitter:image", content: image },
    ],
    links: [
      { rel: "canonical", href: url(path, lang) },
      { rel: "alternate", hrefLang: "es-AR", href: url(path, "es") },
      { rel: "alternate", hrefLang: "en", href: url(path, "en") },
      { rel: "alternate", hrefLang: "x-default", href: url(path, "es") },
    ],
    jsonLd: buildHelpJsonLd(article, lang),
  };
}

// schema.org for what the page shows: a CollectionPage listing every guide, or one guide as a TechArticle with
// its steps as a HowTo and its questions as a FAQPage. No ratings, prices or counts.
export function buildHelpJsonLd(article, lang) {
  const path = article ? article.path : HELP_PATH;
  const pageUrl = url(path, lang);
  const t = article ? article[lang] : HELP_INDEX[lang];
  const breadcrumb = {
    "@type": "BreadcrumbList",
    itemListElement: helpBreadcrumb(article, lang).map((crumb, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: crumb.name,
      item: url(crumb.path, lang),
    })),
  };
  const graph = article
    ? [
        {
          "@type": "TechArticle",
          "@id": `${pageUrl}#article`,
          url: pageUrl,
          headline: t.title,
          description: t.description,
          inLanguage: inLanguage(lang),
          dateModified: HELP_UPDATED,
          author: { "@id": ORGANIZATION["@id"] },
          publisher: { "@id": ORGANIZATION["@id"] },
          isPartOf: { "@type": "WebSite", name: "PawPi", url: `${SITE_URL}/` },
        },
        {
          "@type": "HowTo",
          "@id": `${pageUrl}#pasos`,
          name: t.title,
          inLanguage: inLanguage(lang),
          step: t.steps.map((step, n) => ({
            "@type": "HowToStep",
            position: n + 1,
            name: step.title,
            text: step.body,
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
      ]
    : [
        {
          "@type": "CollectionPage",
          "@id": `${pageUrl}#webpage`,
          url: pageUrl,
          name: t.title,
          description: t.description,
          inLanguage: inLanguage(lang),
          dateModified: HELP_UPDATED,
          publisher: { "@id": ORGANIZATION["@id"] },
          hasPart: HELP_ARTICLES.map((a) => ({
            "@type": "TechArticle",
            url: url(a.path, lang),
            headline: a[lang].title,
          })),
        },
      ];
  const data = { "@context": "https://schema.org", "@graph": [...graph, breadcrumb, ORGANIZATION] };
  // "<" is escaped so no value can ever close the surrounding <script> element.
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
