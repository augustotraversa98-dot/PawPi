import { langFromSearch } from "@/lib/legal/lang";
import { APP_STORE_ID, SITE_URL, appStoreUrl } from "@/lib/brand/tokens";
import { HOME_COPY } from "@/lib/home/copy";
import { LEGAL_DESCRIPTIONS, LEGAL_TITLES } from "@/lib/legal/titles";
import { landingByPath } from "@/lib/landings/pages";
import { helpByPath } from "@/lib/help/articles";
import { ORGANIZATION } from "@/lib/landings/meta";
import { DEFAULT_VISITOR_LANG, htmlLang, isVisitorLangPath, langParam } from "@/lib/publicPet/lang";

// <head> data for the public pages that must be in the SERVER-rendered HTML: link-preview crawlers and
// Safari's smart banner read the raw document and never run our scripts. components/brand/PublicHead.jsx
// renders it from root.tsx, and it is the only owner of these tags (no page calls useDocumentHead for them).

// The public marketing/legal pages, plus every use-case landing page (lib/landings/pages.js) and the business
// help center (lib/help/articles.js).
const PUBLIC_PATHS = ["/", "/privacy", "/terms", "/eula", "/support", "/child-safety"];

export function isPublicPath(pathname) {
  const path = String(pathname || "").replace(/(.)\/+$/, "$1");
  return PUBLIC_PATHS.includes(path) || landingByPath(path) != null || helpByPath(path) != null;
}

// Pages under /p/ (pet tag, vet card) open for anyone holding the private link and show one pet's data,
// so they must never be indexed: public/robots.txt disallows /p/ and the server-rendered head carries
// noindex. The vet invite page (/vet-invite), the clinic invitation (/invitacion), the page where a family answers a clinic that asks to link a pet (/vincular) and the shared record page (/shared-record) are reached by a private link
// too and also carry noindex. Case-insensitive because the router also matches /P/Tag/....
export function isPrivateLinkPath(pathname) {
  return /^\/+(p|vet-invite|invitacion|vincular|shared-record)(\/|$)/i.test(String(pathname || ""));
}

// <html lang>. A public page follows ?lang (Spanish by default). The provider panel and the private-link pages follow
// the viewer's language (lib/publicPet/lang.js), passed in by the browser; without it, ?lang or Spanish. The rest of
// the web app is English.
export function documentLang(pathname, search, visitorLang) {
  if (isVisitorLangPath(pathname)) {
    return htmlLang(visitorLang ?? langParam(search) ?? DEFAULT_VISITOR_LANG);
  }
  if (!isPublicPath(pathname)) return "en";
  return langFromSearch(search) === "en" ? "en" : "es-AR";
}

// The <title> of the homepage and the legal/support pages, in the server-rendered HTML so crawlers that never
// run scripts still read it. Landing pages get theirs from lib/landings/meta.js instead. A legal page title
// carries the brand ("Política de Privacidad | PawPi") so a search result says whose policy it is.
export function publicPageTitle(pathname, search) {
  const lang = langFromSearch(search);
  const path = String(pathname || "").replace(/(.)\/+$/, "$1");
  if (path === "/") return HOME_COPY[lang].title;
  const legal = LEGAL_TITLES[path.slice(1)];
  if (!legal) return null;
  return /PawPi/.test(legal[lang]) ? legal[lang] : `${legal[lang]} | PawPi`;
}

// The whole SEO <head> of the homepage and the legal/support pages: title, meta description, canonical and
// hreflang alternates (es-AR default URL, English at ?lang=en, x-default → Spanish). Server-rendered by
// components/brand/PublicHead.jsx, so search engines and AI crawlers that never run our scripts read every tag
// (before, description/canonical/hreflang were added by client JavaScript only). Null for any other path.
export function publicPageHead(pathname, search) {
  const path = String(pathname || "").replace(/(.)\/+$/, "$1");
  const title = publicPageTitle(path, search);
  if (!title) return null;
  const lang = langFromSearch(search);
  const description =
    path === "/" ? HOME_COPY[lang].description : LEGAL_DESCRIPTIONS[path.slice(1)]?.[lang];
  const base = `${SITE_URL}${path}`;
  const en = `${base}?lang=en`;
  return {
    title,
    description,
    links: [
      { rel: "canonical", href: lang === "en" ? en : base },
      { rel: "alternate", hrefLang: "es-AR", href: base },
      { rel: "alternate", hrefLang: "en", href: en },
      { rel: "alternate", hrefLang: "x-default", href: base },
    ],
  };
}

export function appleItunesAppContent() {
  return `app-id=${APP_STORE_ID}`;
}

// Homepage Open Graph + Twitter card tags, with the self-hosted 1200x630 card.
export function buildHomeSocialMeta({ search }) {
  const lang = langFromSearch(search);
  const { title, description, hero } = HOME_COPY[lang];
  const url = lang === "en" ? `${SITE_URL}/?lang=en` : `${SITE_URL}/`;
  const image = `${SITE_URL}/images/home/og-${lang}.jpg`;

  return [
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: "PawPi" },
    { property: "og:title", content: title },
    { property: "og:description", content: description },
    { property: "og:url", content: url },
    { property: "og:locale", content: lang === "en" ? "en_US" : "es_AR" },
    { property: "og:image", content: image },
    { property: "og:image:width", content: "1200" },
    { property: "og:image:height", content: "630" },
    { property: "og:image:alt", content: hero.title.join(" ") },
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:title", content: title },
    { name: "twitter:description", content: description },
    { name: "twitter:image", content: image },
  ];
}

// schema.org SoftwareApplication for the homepage, serialized for an inline JSON-LD block. Only facts we
// can stand behind: no ratings, reviews, prices or counts.
export function buildHomeJsonLd({ search }) {
  const lang = langFromSearch(search);
  const data = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "PawPi",
    description: HOME_COPY[lang].description,
    operatingSystem: "iOS",
    applicationCategory: "LifestyleApplication",
    url: lang === "en" ? `${SITE_URL}/?lang=en` : `${SITE_URL}/`,
    downloadUrl: appStoreUrl(lang),
    inLanguage: ["es-AR", "en"],
    publisher: ORGANIZATION,
  };
  // "<" is escaped so no value can ever close the surrounding <script> element.
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
