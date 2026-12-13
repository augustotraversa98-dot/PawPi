// PawPi Sites renderer: turns a business's PawPi data into a complete, server-rendered website.
//
// Everything a person or an AI agent needs is in the raw HTML (no client JavaScript at all): name, services with
// prices, products, opening hours, address, reviews, plus schema.org JSON-LD. The same model also renders a
// markdown version and an llms.txt for agents. Pure functions over a plain model, so the tests pin the output.
// Leaf module: relative imports only.
//
// Brand: the frame uses only the PawPi palette (pawpi-brand-kit/BRAND-GUIDELINES.md), set in Yeseva One (titles) + Lato
// (body), self-hosted (public/fonts); the content is the
// business's own name, logo, photos and (0193) its own brand colour, which replaces the theme's accent on the hero and
// the main buttons. Text on that colour is PawPi cream or brown (./brand.js picks the one that reads). The footer's
// "made with PawPi" stays PawPi brown. No paw mark is drawn here.

import { SITE_COPY, fillCopy, siteLang } from "./copy.js";
import { contrastRatio, normalizeHex, readableOn, textOn, tint } from "./brand.js";
import { fontFaces } from "./fonts.js";
import { googleMapsUrl } from "../mapLinks.js";

export const SITE_THEMES = ["calido", "clinico", "jugueton"];

// Approved colours only (brand kit §4).
const C = {
  coral: "#FF6F61",
  brown: "#3B241B",
  cream: "#FFF7EF",
  card: "#FFFCF8",
  sand: "#F8EBDD",
  peach: "#FFD9B3",
  muted: "#7A6254",
  border: "#F0E0D0",
};

const THEME_STYLE = {
  // Warm: cream page, coral actions.
  calido: { page: C.cream, hero: C.sand, accent: C.coral, accentText: C.cream, radius: 24 },
  // Clinical: lighter card page, brown actions, quieter accents.
  clinico: { page: C.card, hero: C.cream, accent: C.brown, accentText: C.cream, radius: 14 },
  // Playful: peach hero, coral actions, rounder cards.
  jugueton: { page: C.cream, hero: C.peach, accent: C.coral, accentText: C.cream, radius: 32 },
};

const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const SCHEMA_DAYS = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

const SCHEMA_TYPES = {
  vet: "VeterinaryCare",
  shop: "PetStore",
  shelter: "AnimalShelter",
};

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Only http(s) URLs reach an href/src; anything else (javascript:, data:) is dropped.
export function safeUrl(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

const typeKey = (type) => (SITE_COPY.es.types[type] ? type : "other");

export function formatPrice(cents, lang) {
  if (cents == null || !Number.isFinite(Number(cents))) return null;
  const units = Number(cents) / 100;
  const whole = Number.isInteger(units);
  const number = units.toLocaleString(lang === "en" ? "en-US" : "es-AR", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `$ ${number}`;
}

function readTime(value) {
  const match = typeof value === "string" ? value.trim().match(/^(\d{1,2})(?::(\d{2}))?$/) : null;
  if (!match) return null;
  return `${match[1].padStart(2, "0")}:${match[2] ?? "00"}`;
}

function readRange(item) {
  let parts = null;
  if (typeof item === "string") parts = item.split("-");
  else if (item && typeof item === "object") parts = [item.open, item.close];
  if (parts?.length !== 2) return null;
  const [open, close] = parts.map(readTime);
  return open && close ? { open, close } : null;
}

// hours_json (lib/hours.js shapes) → [{ day, closed?, allDay?, ranges }] for the days that are set.
export function readHours(hours) {
  if (!hours || typeof hours !== "object") return [];
  const out = [];
  for (const day of DAY_KEYS) {
    const value = hours[day];
    if (value === undefined) continue;
    if (value === null || value === false || (typeof value === "string" && value.trim().toLowerCase() === "closed")) {
      out.push({ day, closed: true, ranges: [] });
      continue;
    }
    const ranges = (Array.isArray(value) ? value : [value]).map(readRange).filter(Boolean);
    if (ranges.length === 0) continue;
    const allDay = ranges.length === 1 && ranges[0].open === "00:00" && ranges[0].close === "24:00";
    out.push({ day, allDay, ranges });
  }
  return out;
}

function ratingText(provider, t) {
  const count = Number(provider.review_count) || 0;
  if (count === 0 || provider.avg_rating == null) return null;
  const rating = Number(provider.avg_rating).toFixed(1).replace(".", t.htmlLang === "en" ? "." : ",");
  return count === 1 ? fillCopy(t.ratingSummaryOne, { rating }) : fillCopy(t.ratingSummary, { rating, count });
}

function waLink(whatsapp) {
  const digits = String(whatsapp ?? "").replace(/[^0-9]/g, "");
  return digits.length >= 8 ? `https://wa.me/${digits}` : null;
}

function telLink(phone) {
  const cleaned = String(phone ?? "").replace(/[^0-9+]/g, "");
  return cleaned.length >= 6 ? `tel:${cleaned}` : null;
}

export function siteDescription(model, lang) {
  const t = SITE_COPY[siteLang(lang)];
  const type = t.types[typeKey(model.provider.provider_type)];
  const text = model.site?.tagline || model.provider.bio || fillCopy(t.descriptionFallback, { type });
  return String(text).replace(/\s+/g, " ").trim().slice(0, 160);
}

// ─── schema.org JSON-LD ─────────────────────────────────────────────────────────────────────────────────────────

// One location's address, map point, phone and opening hours, as schema.org properties.
function placeProps(location) {
  const out = {};
  if (!location) return out;
  if (location.phone) out.telephone = location.phone;
  if (location.address) out.address = { "@type": "PostalAddress", streetAddress: location.address, addressCountry: "AR" };
  if (location.lat != null && location.lng != null) {
    out.geo = { "@type": "GeoCoordinates", latitude: Number(location.lat), longitude: Number(location.lng) };
  }
  const hours = readHours(location.hours_json).filter((d) => !d.closed);
  if (hours.length > 0) {
    out.openingHoursSpecification = hours.flatMap((d) =>
      d.ranges.map((r) => ({
        "@type": "OpeningHoursSpecification",
        dayOfWeek: `https://schema.org/${SCHEMA_DAYS[d.day]}`,
        opens: r.open,
        closes: r.close === "24:00" ? "23:59" : r.close,
      })),
    );
  }
  return out;
}

// A product's stock as schema.org availability. Only a positive stock is stated: shop_products.stock_qty defaults to
// 0, so 0 can mean "not tracked in PawPi" as easily as "sold out", and telling an agent a shop is out of something it
// has on the shelf would cost the business a sale.
export function productAvailability(product) {
  return product?.in_stock === true ? "https://schema.org/InStock" : null;
}

export function buildJsonLd(model, url) {
  const { provider, site, locations = [], services = [], products = [] } = model;
  const location = locations[0];
  const data = {
    "@context": "https://schema.org",
    "@type": SCHEMA_TYPES[provider.provider_type] ?? "LocalBusiness",
    "@id": `${url}#business`,
    name: provider.name,
    url,
    description: siteDescription(model, "es"),
  };
  const logo = safeUrl(provider.logo_url);
  const cover = safeUrl(provider.cover_image_url);
  if (logo) data.logo = logo;
  if (cover || logo) data.image = cover || logo;
  Object.assign(data, placeProps(location));
  if (!data.telephone && site?.whatsapp) data.telephone = site.whatsapp;
  // Every other branch is its own place, with its own address and hours.
  const branches = locations.slice(1).map((l, i) => ({
    "@type": data["@type"],
    "@id": `${url}#location-${i + 2}`,
    name: l.name ? `${provider.name} · ${l.name}` : provider.name,
    ...placeProps(l),
  }));
  if (branches.length > 0) data.department = branches;
  const sameAs = [provider.instagram_url, provider.facebook_url, provider.google_maps_url, provider.website_url]
    .map(safeUrl)
    .filter(Boolean);
  if (sameAs.length > 0) data.sameAs = sameAs;
  const map = safeUrl(provider.google_maps_url);
  if (map) data.hasMap = map;

  const offers = [
    ...services.map((s) => ({
      "@type": "Offer",
      itemOffered: { "@type": "Service", name: s.name, ...(s.description ? { description: s.description } : {}) },
      ...(s.price_cents != null ? { price: (Number(s.price_cents) / 100).toFixed(2), priceCurrency: "ARS" } : {}),
    })),
    ...products.map((p) => {
      const availability = productAvailability(p);
      return {
        "@type": "Offer",
        itemOffered: {
          "@type": "Product",
          name: p.name,
          ...(p.description ? { description: p.description } : {}),
          ...(safeUrl(p.image_url) ? { image: safeUrl(p.image_url) } : {}),
          ...(p.brand ? { brand: { "@type": "Brand", name: p.brand } } : {}),
          ...(p.category ? { category: p.category } : {}),
        },
        price: (Number(p.price_cents) / 100).toFixed(2),
        priceCurrency: p.currency || "ARS",
        ...(availability ? { availability } : {}),
      };
    }),
  ];
  if (offers.length > 0) {
    data.hasOfferCatalog = { "@type": "OfferCatalog", name: provider.name, itemListElement: offers };
  }
  // No aggregateRating / review here: Google treats reviews of a business marked up on that business's own site as
  // "self-serving" (no star rich results, and it can read as spammy markup). The reviews stay visible on the page and in
  // index.md / llms.txt.
  return data;
}

/**
 * The page's schema.org graph: the business (with its booking action and photos), the questions it answers on the page
 * (FAQPage, only what is visible), its adoptable pets as a list of their pages, and on a pet page the breadcrumb and the
 * pet's page. Everything comes from the live listing, so an agent can quote it as is.
 */
export function buildPageGraph(model, url, { faq = [], bookUrl = null, photos = [], pets = [], pet = null, petUrl = null, lang = "es" } = {}) {
  const { "@context": _context, ...business } = buildJsonLd(model, url);
  const images = [...new Set([business.image, ...photos].filter(Boolean))];
  if (images.length > 0) business.image = images.length > 1 ? images : images[0];
  business.knowsLanguage = ["es-AR", "en"];
  business.currenciesAccepted = "ARS";
  if (bookUrl) {
    business.potentialAction = {
      "@type": (model.services ?? []).length > 0 ? "ReserveAction" : "OrderAction",
      target: { "@type": "EntryPoint", urlTemplate: bookUrl, actionPlatform: ["https://schema.org/MobileWebPlatform", "https://schema.org/IOSPlatform"] },
    };
  }
  const graph = [business];
  if (!pet && faq.length >= 2) {
    graph.push({
      "@type": "FAQPage",
      "@id": `${url}#faq`,
      inLanguage: lang === "en" ? "en" : "es-AR",
      mainEntity: faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
    });
  }
  if (!pet && url && pets.length > 0) {
    graph.push({
      "@type": "ItemList",
      "@id": `${url}#adopcion`,
      name: lang === "en" ? `Pets for adoption at ${model.provider.name}` : `Mascotas en adopción en ${model.provider.name}`,
      itemListElement: pets.map((p, i) => ({ "@type": "ListItem", position: i + 1, url: `${url}/adoptar/${Number(p.id)}`, name: p.name })),
    });
  }
  if (pet && petUrl) {
    graph.push(
      {
        "@type": "WebPage",
        "@id": petUrl,
        url: petUrl,
        name: `${pet.name} · ${model.provider.name}`,
        inLanguage: lang === "en" ? "en" : "es-AR",
        ...(pet.story ? { description: String(pet.story).slice(0, 300) } : {}),
        ...(pet.photo ? { primaryImageOfPage: { "@type": "ImageObject", url: pet.photo } } : {}),
        isPartOf: { "@id": `${url}#business` },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: model.provider.name, item: url },
          { "@type": "ListItem", position: 2, name: lang === "en" ? "Adoption" : "Adopción", item: `${url}#adopcion` },
          { "@type": "ListItem", position: 3, name: pet.name, item: petUrl },
        ],
      },
    );
  }
  return { "@context": "https://schema.org", "@graph": graph };
}

// JSON inside <script> must not be able to close the tag.
export function jsonLdScript(data) {
  const json = JSON.stringify(data).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
  return `<script type="application/ld+json">${json}</script>`;
}

// ─── HTML ───────────────────────────────────────────────────────────────────────────────────────────────────────
//
// A landing page, not an app screen: a glass nav that stays on top, a big two-tone headline, large rounded cards,
// swipeable rails of services and products, a full-bleed band for the story, and a closing call to action. Motion is
// pure CSS (no client JavaScript): smooth anchor scrolling, a short entrance on the hero, and sections that rise into
// view through scroll-driven animations where the browser supports them (elsewhere they are simply visible). Every
// animation sits behind prefers-reduced-motion: no-preference. Translucent tints are rgba() of the approved colours.

const GLASS = "rgba(255,247,239,0.82)"; // cream
const SHADE = "rgba(59,36,27,0.08)"; // brown
const OVERLAY = "linear-gradient(180deg,rgba(59,36,27,0.5) 0%,rgba(59,36,27,0) 38%,rgba(59,36,27,0) 52%,rgba(59,36,27,0.72) 100%)";

// ─── Layouts ────────────────────────────────────────────────────────────────────────────────────────────────────
// Each look is its own layout, not only a palette: calido is the modern landing page above; clinico is editorial (a split
// photo hero, a numbered service list on a dark band, a stats row, one large quote); jugueton is a bold shop (capital
// headline, a stats row, a product grid, a dark offer band). Their rules are scoped to body.l-<theme>.
const DIM = "rgba(255,247,239,0.68)"; // cream on brown, secondary text
const RULE = "rgba(255,247,239,0.18)"; // cream hairline on brown
const LINE = "rgba(59,36,27,0.16)"; // brown hairline

function layoutStyles(theme, s, ink, r) {
  if (theme === "clinico") {
    return `
.l-clinico h1{font-size:clamp(40px,6vw,78px);max-width:12ch;margin-top:18px}
.l-clinico .kicker{color:${C.muted};font-weight:700;font-size:clamp(19px,2vw,23px);letter-spacing:-0.01em;max-width:34ch}
.ed-hero{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,.95fr);gap:56px;align-items:stretch;padding-top:48px;padding-bottom:8px}
.ed-text{display:flex;flex-direction:column;justify-content:center}
.ed-facts{display:flex;flex-wrap:wrap;gap:16px 36px;margin-top:40px;padding-top:22px;border-top:1px solid ${C.border};color:${C.muted};font-weight:700;font-size:14px}
.ed-facts b{display:block;color:${C.brown};font-size:16px}
.ed-media{position:relative;min-height:540px;border-radius:${r}px;overflow:hidden;background:${C.brown};isolation:isolate}
.ed-media img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:-1}
.ed-chip{position:absolute;left:20px;bottom:20px;background:${C.cream};color:${C.brown};border-radius:${r}px;padding:16px 22px;box-shadow:0 12px 32px ${SHADE};font-weight:700;font-size:14px}
.ed-chip b{display:block;font-size:34px;line-height:1;letter-spacing:-0.03em;font-weight:800}
.ed-menu{display:flex;flex-direction:column;background:${C.brown};color:${C.cream};padding:36px}
.ed-menu p{margin:0 0 14px;font-weight:800;color:${C.peach}}
.ed-menu ul{list-style:none;margin:0;padding:0}
.ed-menu li{display:flex;justify-content:space-between;gap:16px;padding:16px 0;border-bottom:1px solid ${RULE};font-weight:700;font-size:18px}
.ed-band{background:${C.brown};color:${C.cream};padding:104px 0;margin-top:96px}
.ed-split{display:grid;grid-template-columns:minmax(0,.85fr) minmax(0,1.15fr);gap:64px;align-items:start}
.ed-band h2 .a,.l-clinico .ed-band h2 .a{color:${C.peach}}
.ed-intro{color:${DIM};font-size:18px;margin:18px 0 0;max-width:32ch}
.ed-list{list-style:none;margin:0;padding:0;border-top:1px solid ${RULE}}
.ed-row{display:grid;grid-template-columns:48px minmax(0,1fr) auto;gap:18px;padding:24px 0;border-bottom:1px solid ${RULE};align-items:baseline;transition:padding .35s cubic-bezier(.2,.7,.2,1)}
.ed-row:hover{padding-left:12px}
.ed-n{color:${C.peach};font-weight:800;font-size:15px}
.ed-row h3{margin:0;font-size:22px;font-weight:800;letter-spacing:-0.015em}
.ed-row p{margin:6px 0 0;color:${DIM}}
.ed-end{text-align:right;font-weight:800;font-size:18px;white-space:nowrap}
.ed-end .price{color:${C.cream}}
.ed-end small{display:block;color:${DIM};font-weight:700;font-size:13px}
.ed-end .btn{margin-top:10px}
.ed-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));border-top:1px solid ${C.border};border-bottom:1px solid ${C.border};margin-top:96px}
.ed-stat{padding:40px 28px}
.ed-stat+.ed-stat{border-left:1px solid ${C.border}}
.ed-stat b{display:block;font-size:clamp(44px,5vw,68px);font-weight:800;letter-spacing:-0.04em;line-height:1}
.ed-stat span{display:block;margin-top:10px;color:${C.muted};font-weight:700}
.ed-quote{text-align:center;max-width:900px;margin:0 auto}
.ed-quote .mark{display:block;font-size:110px;line-height:.7;font-weight:800;color:${ink}}
.ed-quote blockquote p{font-size:clamp(24px,3.2vw,38px);font-weight:800;letter-spacing:-0.02em;line-height:1.22;margin:14px 0 18px}
.ed-quote figcaption{color:${C.muted};font-weight:700}
.ed-more{margin-top:48px}
.ed-about{display:grid;grid-template-columns:minmax(0,.85fr) minmax(0,1.15fr);gap:64px;border-top:1px solid ${C.border};padding-top:48px}
.ed-about p{font-size:clamp(18px,1.8vw,22px);line-height:1.55;margin:0 0 16px}
.ed-cta{background:${s.hero === C.cream ? C.sand : s.hero};margin-top:110px;padding:110px 0;text-align:center}
.ed-cta h2{max-width:15ch;margin:0 auto}
.ed-cta p{color:${C.muted};font-size:19px;margin:16px 0 0}
.ed-cta .actions{justify-content:center}
.l-clinico footer{margin-top:0}
@media (max-width:860px){.ed-hero,.ed-split,.ed-about{grid-template-columns:1fr;gap:28px}.ed-media{min-height:380px}.ed-stat+.ed-stat{border-left:0;border-top:1px solid ${C.border}}}
@media (max-width:720px){.ed-band{padding:72px 0;margin-top:72px}.ed-row{grid-template-columns:36px minmax(0,1fr)}.ed-end{grid-column:2;text-align:left}.ed-stats{margin-top:72px}.ed-cta{padding:80px 0;margin-top:80px}}
`;
  }
  if (theme === "jugueton") {
    return `
.l-jugueton h1{text-transform:uppercase;font-weight:800;letter-spacing:-0.035em;font-size:clamp(44px,7.2vw,96px);line-height:.94;max-width:11ch;margin-top:16px}
.l-jugueton .kicker{color:${C.brown};font-weight:700;font-size:clamp(18px,1.8vw,21px);letter-spacing:0;max-width:40ch;opacity:.8}
.l-jugueton h2{text-transform:uppercase;font-weight:800;letter-spacing:-0.03em}
.l-jugueton .head{justify-content:center;text-align:center}
.bd-hero{background:${s.hero};border-radius:0 0 ${r + 16}px ${r + 16}px;padding:40px 0 64px;overflow:hidden}
.bd-grid{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,.9fr);gap:40px;align-items:center}
.bd-stats{display:flex;flex-wrap:wrap;gap:18px 0;margin-top:40px}
.bd-stats div{padding:0 28px;border-left:1px solid ${LINE}}
.bd-stats div:first-child{padding-left:0;border-left:0}
.bd-stats b{display:block;font-size:clamp(28px,3vw,42px);font-weight:800;letter-spacing:-0.03em;line-height:1.05}
.bd-stats span{color:${C.muted};font-weight:700;font-size:14px}
.bd-art{position:relative;width:100%;max-width:520px;aspect-ratio:1;justify-self:end;isolation:isolate}
.bd-art img,.bd-mono{width:100%;height:100%;object-fit:cover;border-radius:48% 48% ${r}px 48%;display:block}
.bd-mono{display:flex;align-items:center;justify-content:center;background:${s.accent};color:${s.accentText};font-weight:800;font-size:clamp(120px,18vw,240px);line-height:1}
.bd-art::before{content:"";position:absolute;width:30%;aspect-ratio:1;border-radius:50%;background:${C.brown};right:-3%;bottom:-3%;z-index:-1}
.bd-art::after{content:"";position:absolute;width:14%;aspect-ratio:1;border-radius:50%;background:${s.accent};left:2%;top:6%}
.l-jugueton .marquee{margin-top:40px}
.l-jugueton .band{background:${s.hero};color:${C.brown}}
.l-jugueton .band p{color:${C.brown}}
.l-jugueton .band h2 .a{color:${C.muted}}
.l-jugueton .mtrack span{text-transform:uppercase;font-weight:800;letter-spacing:-0.01em}
.bd-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:22px}
.bd-item{text-decoration:none}
.bd-ph{aspect-ratio:1;border-radius:${r - 6}px;background:${C.sand};overflow:hidden;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:64px;color:${C.peach};transition:transform .4s cubic-bezier(.2,.7,.2,1)}
.bd-ph img{width:100%;height:100%;object-fit:cover}
.bd-item:hover .bd-ph{transform:translateY(-4px) rotate(-1deg)}
.bd-item h3{font-size:18px;font-weight:800;margin:14px 0 2px;letter-spacing:-0.01em}
.bd-item .type{margin:0}
.bd-item .meta{margin-top:6px}
.bd-svc{background:${C.card};border:2px solid ${C.brown};border-radius:${r - 6}px;padding:24px;display:flex;flex-direction:column;min-height:220px;box-shadow:6px 6px 0 ${C.brown};transition:transform .25s ease,box-shadow .25s ease}
.bd-svc:hover{transform:translate(-2px,-2px);box-shadow:8px 8px 0 ${C.brown}}
.bd-svc .price{white-space:nowrap}
.bd-svc h3{font-size:22px;font-weight:800;margin:0 0 6px;text-transform:uppercase;letter-spacing:-0.02em}
.bd-svc p{color:${C.muted};margin:0}
.bd-svc .foot{margin-top:auto;padding-top:18px;display:flex;align-items:center;justify-content:space-between;gap:10px}
.bd-cta{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:28px;background:${C.brown};color:${C.cream};border-radius:${r}px;padding:56px;margin-top:110px}
.bd-cta h2{color:${C.cream};max-width:14ch}
.bd-cta h2 .a{color:${C.peach}}
.bd-cta p{margin:12px 0 0;color:${DIM};font-size:18px}
.bd-cta .btn.ghost{color:${C.cream};border-color:${C.cream}}
@media (max-width:860px){.bd-grid{grid-template-columns:1fr}.bd-art{justify-self:center;max-width:420px}}
@media (max-width:720px){.bd-stats div{padding:0 16px}.bd-cta{padding:36px 24px;margin-top:80px}.bd-shop{grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.bd-svc{min-height:0}}
`;
  }
  return "";
}

// The business's real numbers, for the stats rows. Only what exists is shown.
function statsOf(model, t, lang) {
  const { provider, services = [], products = [] } = model;
  const out = [];
  const count = Number(provider.review_count) || 0;
  if (count > 0 && provider.avg_rating != null) {
    out.push([Number(provider.avg_rating).toFixed(1).replace(".", lang === "en" ? "." : ","), t.statRating]);
    out.push([String(count), t.reviews]);
  }
  // A count is only worth a headline number from three up ("1 service" reads as thin, not as a fact to show off).
  if (services.length >= 3) out.push([String(services.length), t.services]);
  if (products.length >= 3) out.push([String(products.length), t.products]);
  return out.length >= 2 ? out : [];
}

function styles(theme, site = {}) {
  const base = THEME_STYLE[theme] ?? THEME_STYLE.calido;
  const brand = normalizeHex(site.brand_color);
  const second = normalizeHex(site.accent_color);
  const font = fontFaces(site.font_pair);
  // The business's own colour: main buttons and stars in it, the hero cards a soft tint of it.
  const s0 = brand ? { ...base, accent: brand, accentText: textOn(brand), hero: tint(brand), stars: brand } : base;
  // The business's second colour (0205) tints the soft cards (steps, rating) and colours the second tone of headlines.
  const s = { ...s0, soft: second ? tint(second, 0.18) : s0.hero };
  // The second tone of a headline: the accent colour where it reads as large text on the page (3:1), otherwise the
  // PawPi muted brown (coral on cream does not reach 3:1).
  const ink = second ? readableOn(second, s.page, 3) : contrastRatio(s.accent, s.page) >= 3 ? s.accent : C.muted;
  const r = s.radius;
  return `
${font.css}
:root{--title:${font.title};--tw:${font.titleWeight}}
*{box-sizing:border-box}
html{scroll-behavior:smooth;scroll-padding-top:88px;-webkit-text-size-adjust:100%}
body{margin:0;background:${s.page};color:${C.brown};font-family:${font.body};line-height:1.55;-webkit-font-smoothing:antialiased}
a{color:inherit}
img{max-width:100%}
.wrap{max-width:1200px;margin:0 auto;padding:0 24px}
.skip{position:absolute;left:-9999px;top:8px;background:${C.brown};color:${C.cream};padding:8px 14px;border-radius:999px;z-index:30}
.skip:focus{left:8px}
.preview{background:${C.brown};color:${C.cream};text-align:center;padding:10px 16px;font-weight:700;font-size:14px}
.nav{position:sticky;top:0;z-index:20;background:${GLASS};-webkit-backdrop-filter:saturate(1.4) blur(16px);backdrop-filter:saturate(1.4) blur(16px);border-bottom:1px solid transparent}
.navin{display:flex;align-items:center;gap:20px;height:68px}
.brand{display:flex;align-items:center;gap:10px;text-decoration:none;font-weight:800;letter-spacing:-0.02em;font-size:18px;min-width:0}
.brand span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.brand img{width:36px;height:36px;border-radius:50%;object-fit:cover;flex:none;background:${C.card}}
.links{display:flex;gap:4px;margin-left:auto}
.links a{text-decoration:none;font-weight:700;font-size:15px;padding:8px 12px;border-radius:999px}
.links a:hover{background:${SHADE}}
.navend{display:flex;align-items:center;gap:8px;margin-left:auto}
.links+.navend{margin-left:8px}
.lang{font-weight:700;font-size:14px;text-decoration:none;padding:8px 12px;border-radius:999px}
.lang:hover{background:${SHADE}}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:14px 26px;border-radius:999px;font-weight:800;text-decoration:none;border:2px solid ${s.accent};transition:transform .2s ease,box-shadow .2s ease;white-space:nowrap}
.btn:hover{transform:translateY(-1px);box-shadow:0 8px 24px ${SHADE}}
.btn.primary{background:${s.accent};color:${s.accentText}}
.btn.ghost{background:transparent;color:${C.brown};border-color:${C.brown}}
.btn.sm{padding:9px 18px;font-size:15px}
.btn.light{background:${C.cream};color:${C.brown};border-color:${C.cream}}
.hero{padding:40px 0 24px}
.eyebrow{display:inline-flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0;font-weight:700;color:${C.muted};font-size:15px}
.eyebrow .dot{width:4px;height:4px;border-radius:50%;background:${C.muted}}
.stars{color:${s.stars ?? C.coral};letter-spacing:1px}
h1{font-weight:800;letter-spacing:-0.035em;font-size:clamp(44px,8.4vw,104px);line-height:0.98;margin:14px 0 0;max-width:14ch;text-wrap:balance}
.kicker{font-weight:800;letter-spacing:-0.025em;font-size:clamp(24px,3.4vw,40px);line-height:1.12;margin:14px 0 0;color:${ink};max-width:24ch;text-wrap:balance}
.actions{display:flex;flex-wrap:wrap;gap:12px;margin-top:28px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px;margin-top:40px}
.big{position:relative;display:flex;flex-direction:column;justify-content:space-between;min-height:340px;border-radius:${r + 8}px;padding:28px;text-decoration:none;overflow:hidden;isolation:isolate}
.big.photo{color:${C.cream};background:${C.brown}}
.big.photo img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:-2;transition:transform .8s cubic-bezier(.2,.7,.2,1)}
.big.photo::after{content:"";position:absolute;inset:0;background:${OVERLAY};z-index:-1}
.big.photo:hover img{transform:scale(1.04)}
.big.accent{background:${s.accent};color:${s.accentText}}
.big.soft{background:${s.hero};color:${C.brown}}
.big .t{font-weight:800;letter-spacing:-0.025em;font-size:clamp(26px,3vw,36px);line-height:1.08;margin:0}
.big .t em{font-style:normal;opacity:.78}
.big .s{display:flex;align-items:center;justify-content:space-between;gap:12px;font-weight:700;margin:0}
.arrow{display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;border-radius:50%;background:${GLASS};color:${C.brown};font-weight:800;flex:none;transition:transform .25s ease}
a:hover>.arrow,a:hover .arrow{transform:translateX(3px)}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px;margin-top:12px}
.tile{display:flex;align-items:center;justify-content:space-between;gap:12px;background:${C.card};border:1px solid ${C.border};border-radius:${r}px;padding:22px 22px;text-decoration:none;font-weight:800;font-size:18px;letter-spacing:-0.01em;transition:transform .25s ease,box-shadow .25s ease}
.tile:hover{transform:translateY(-2px);box-shadow:0 12px 30px ${SHADE}}
.tile small{display:block;font-weight:700;font-size:14px;color:${C.muted};letter-spacing:0}
.tile .arrow{background:${C.sand}}
.marquee{margin-top:48px;background:${C.brown};color:${C.cream};overflow:hidden;padding:18px 0;white-space:nowrap}
.mtrack{display:inline-flex;gap:0}
.mtrack span{font-weight:800;letter-spacing:-0.02em;font-size:clamp(20px,2.4vw,28px);padding:0 28px}
.mtrack span::after{content:"•";margin-left:56px;color:${C.peach}}
section{padding:88px 0 0}
.head{display:flex;align-items:flex-end;justify-content:space-between;gap:20px;margin-bottom:28px;flex-wrap:wrap}
h2{font-weight:800;letter-spacing:-0.03em;font-size:clamp(34px,5vw,60px);line-height:1.02;margin:0}
h2 .a{color:${ink}}
.rail{display:flex;gap:14px;overflow-x:auto;scroll-snap-type:x mandatory;scroll-padding:0 24px;padding:4px 24px 20px;margin:0 -24px;scrollbar-width:none;-webkit-overflow-scrolling:touch}
.rail::-webkit-scrollbar{display:none}
.rail:focus-visible{outline:2px solid ${C.brown};outline-offset:2px}
.rail>*{scroll-snap-align:start;flex:0 0 min(340px,82%)}
.card{background:${C.card};border:1px solid ${C.border};border-radius:${r}px;padding:24px}
.card h3{margin:0 0 8px;font-size:21px;font-weight:800;letter-spacing:-0.015em;line-height:1.2}
.card p{margin:0 0 8px;color:${C.muted}}
.svc{display:flex;flex-direction:column;min-height:240px}
.svc .chips{display:flex;gap:8px;margin-bottom:18px;min-height:26px}
.svc .foot{margin-top:auto;display:flex;align-items:center;justify-content:space-between;gap:12px;padding-top:16px}
.meta{display:flex;gap:12px;flex-wrap:wrap;align-items:center;font-weight:700}
.price{color:${C.brown};font-weight:800;font-size:20px;letter-spacing:-0.01em}
.chip{background:${C.sand};border-radius:999px;padding:3px 12px;font-size:13px;font-weight:800}
.product{padding:0;overflow:hidden}
.product img,.product .ph{width:100%;aspect-ratio:4/3;object-fit:cover;display:block;background:${C.sand}}
.product .in{padding:20px 22px 22px}
.type{color:${C.muted};font-weight:700;margin:0 0 6px}
.reviews{display:grid;grid-template-columns:minmax(220px,300px) 1fr;gap:20px;align-items:start}
.score{background:${s.soft};border-radius:${r + 8}px;padding:32px}
.score b{display:block;font-size:72px;line-height:1;font-weight:800;letter-spacing:-0.04em}
.score p{margin:10px 0 0;font-weight:700}
.rgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px}
blockquote,figure{margin:0}
.review{display:flex;flex-direction:column;gap:10px}
.review p{color:${C.brown};font-size:17px;margin:0}
.review figcaption{color:${C.muted};font-weight:700;font-size:14px;margin-top:auto}
.empty{color:${C.muted};font-size:17px}
.place{margin-bottom:20px}
.place h3{font-size:22px;font-weight:800;margin:0 0 12px}
.pgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px}
table.hours{border-collapse:collapse;width:100%}
table.hours td{padding:10px 0;border-bottom:1px solid ${C.border}}
table.hours tr:last-child td{border-bottom:0}
table.hours td:last-child{text-align:right;font-weight:800}
.where{display:flex;flex-direction:column;gap:6px}
.where strong{font-size:20px;letter-spacing:-0.01em}
.where .btn{align-self:flex-start;margin-top:auto}
.band{margin:96px 12px 0;background:${C.brown};color:${C.cream};border-radius:${Math.max(28, r + 16)}px;padding:88px 0}
.band h2 .a{color:${C.peach}}
.band .story{display:grid;grid-template-columns:1fr 1.3fr;gap:40px;align-items:start}
.band p{font-size:clamp(18px,1.8vw,22px);line-height:1.55;margin:0 0 16px;color:${C.cream}}
.cta{text-align:center;padding:110px 0 40px}
.cta h2{max-width:16ch;margin:0 auto}
.cta p{color:${C.muted};font-size:19px;margin:16px 0 0}
.cta .actions{justify-content:center}
footer{margin-top:72px;border-top:1px solid ${C.border};padding:40px 0 48px;color:${C.muted};font-size:15px}
footer .fin{display:flex;flex-wrap:wrap;gap:24px 40px;justify-content:space-between;align-items:flex-start}
footer .fname{font-weight:800;color:${C.brown};font-size:20px;letter-spacing:-0.02em;margin:0 0 4px}
footer p{margin:0 0 4px}
footer nav{display:flex;flex-wrap:wrap;gap:8px 18px}
footer a{font-weight:800;color:#3B241B}
.made{margin-top:28px;font-size:14px}
.mbar{display:none}
@media (max-width:860px){.links{display:none}.band .story{grid-template-columns:1fr;gap:12px}.reviews{grid-template-columns:1fr}}
@media (max-width:720px){
.wrap{padding:0 18px}
.navin{height:60px;gap:10px}
.navend .btn{display:none}
.hero{padding-top:28px}
.big{min-height:220px;padding:22px}
.hero .actions .btn{flex:1 1 100%}
.hasbar .hero .actions .btn+.btn{display:none}
section{padding-top:64px}
.rail{padding:4px 18px 16px;margin:0 -18px;scroll-padding:0 18px}
.band{margin:72px 8px 0;padding:64px 0}
.cta{padding:80px 0 24px}
.mbar{display:flex;gap:8px;position:fixed;left:12px;right:12px;bottom:12px;z-index:25;padding:8px;border-radius:999px;background:${GLASS};-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px);box-shadow:0 10px 30px ${SHADE}}
.mbar .btn{flex:1;padding:12px 14px}
body.hasbar{padding-bottom:92px}
}
@keyframes rise{from{opacity:0;transform:translateY(32px)}to{opacity:1;transform:none}}
@keyframes fade{from{opacity:0}to{opacity:1}}
@keyframes settle{from{transform:scale(1.08)}to{transform:scale(1)}}
@keyframes slide{from{transform:translateX(0)}to{transform:translateX(-50%)}}
@keyframes edge{to{border-bottom-color:${C.border};box-shadow:0 6px 24px ${SHADE}}}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}*{transition:none!important}}
@media (prefers-reduced-motion:no-preference){
.in1,.in2,.in3,.in4{animation:rise .9s cubic-bezier(.2,.7,.2,1) both}
.in2{animation-delay:.08s}.in3{animation-delay:.16s}.in4{animation-delay:.26s}
.mtrack{animation:slide 38s linear infinite}
.marquee:hover .mtrack{animation-play-state:paused}
@supports (animation-timeline:view()){
.reveal{animation:rise linear both;animation-timeline:view();animation-range:entry 0% entry 55%}
.rail>.reveal:nth-child(2){animation-range:entry 4% entry 62%}
.rail>.reveal:nth-child(3){animation-range:entry 8% entry 68%}
.big.photo img{animation:settle linear both;animation-timeline:view();animation-range:cover 0% cover 60%}
.nav{animation:edge linear both;animation-timeline:scroll(root);animation-range:0 120px}
}
}
${layoutStyles(theme, s, ink, r)}
${sharedStyles(s, r)}`;
}

// Type (Yeseva One titles + Lato body) and the blocks every layout shares: the visit card, steps and questions.
const DISPLAY = "var(--title)";
function sharedStyles(s, r) {
  return `
h1,h2,.kicker,.big .t,.card h3,.place h3,.score b,.mtrack span,footer .fname,.brand,.ed-chip b,.ed-row h3,.ed-stat b,.ed-quote blockquote p,.ed-quote .mark,.bd-stats b,.bd-item h3,.bd-svc h3,.step h3,.visit .vh,.bd-mono{font-family:${DISPLAY};font-weight:var(--tw);letter-spacing:-0.01em}
h1{letter-spacing:-0.02em;line-height:1.02}
h2{line-height:1.06}
.l-jugueton h1,.l-jugueton h2,.l-jugueton .mtrack span,.bd-svc h3{text-transform:none}
.price,.ed-end{font-family:${DISPLAY};font-weight:var(--tw);letter-spacing:0}
.lede{font-size:clamp(18px,1.7vw,21px);line-height:1.5;color:${C.muted};margin:18px 0 0;max-width:40ch}
.hsplit{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr);gap:48px;align-items:center;padding-top:24px;padding-bottom:12px}
.visit{background:${C.card};border:1px solid ${C.border};border-radius:${r + 10}px;padding:28px;box-shadow:0 24px 60px ${SHADE};display:flex;flex-direction:column;gap:14px;color:${C.brown};text-align:left}
.visit .vh{margin:0;font-size:28px;line-height:1.1}
.visit .vl{margin:4px 0 0;font-weight:700;color:${C.muted};font-size:14px;text-transform:uppercase;letter-spacing:.06em}
.vdays{display:flex;flex-direction:column;gap:10px}
.vday{display:grid;grid-template-columns:76px 1fr;gap:10px;align-items:center}
.vday b{font-weight:900;font-size:15px}
.vtimes{display:flex;flex-wrap:wrap;gap:6px}
.vtimes a,.vtimes span{display:inline-flex;align-items:center;justify-content:center;min-width:64px;min-height:40px;padding:0 12px;border-radius:12px;background:${C.sand};font-weight:700;font-size:15px;text-decoration:none;font-variant-numeric:tabular-nums;transition:background .2s ease,color .2s ease}
.vtimes a:hover{background:${s.accent};color:${s.accentText}}
.vfacts{margin:4px 0 0;display:grid;gap:0}
.vfacts div{display:flex;justify-content:space-between;gap:16px;padding:12px 0;border-top:1px solid ${C.border}}
.vfacts dt{color:${C.muted};font-weight:700}
.vfacts dd{margin:0;font-weight:900;text-align:right}
.visit .btn{width:100%;margin-top:4px}
.vband{padding-top:40px}
.vband .visit{max-width:560px}
.ed-visit{display:flex;align-items:center}
.ed-visit .visit{width:100%}
.bd-visit{background:none!important;box-shadow:none!important;aspect-ratio:auto!important;display:flex;align-items:center}
.bd-visit .visit{width:100%}
.bd-visit::before,.bd-visit::after{display:none!important}
.l-calido .hsplit{background:${s.hero};border-radius:${r + 16}px;padding:56px;margin-top:8px}
.empty{background:${C.card};border:1px solid ${C.border};border-radius:${r}px;padding:24px 28px;max-width:640px}
.sgrid{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
.step{background:${s.soft};border-radius:${r + 6}px;padding:28px;display:flex;flex-direction:column}
.step .sn{display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;border-radius:50%;background:${C.brown};color:${C.cream};font-weight:900}
.step h3{font-size:26px;margin:44px 0 6px}
.step p{margin:0;color:${C.muted};font-size:16px}
.faq{display:grid;grid-template-columns:minmax(0,.8fr) minmax(0,1.2fr);gap:40px;align-items:start}
.qs{border-top:1px solid ${C.border}}
.q{border-bottom:1px solid ${C.border}}
.q summary{list-style:none;cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:16px;padding:22px 0;font-weight:900;font-size:19px}
.q summary::-webkit-details-marker{display:none}
.q summary::after{content:"+";font-family:${DISPLAY};font-size:28px;line-height:1;color:${C.muted};transition:transform .25s ease}
.q[open] summary::after{transform:rotate(45deg)}
.q p{margin:0 0 22px;color:${C.muted};font-size:17px;max-width:60ch}
@media (max-width:860px){.hsplit{grid-template-columns:1fr;gap:28px}.hsplit .htext .actions{display:none}.l-calido .hsplit{padding:28px 20px;margin:0}.faq{grid-template-columns:1fr;gap:8px}.sgrid{grid-template-columns:1fr}.step{min-height:0}.step .sn{margin-bottom:0}.step h3{margin-top:18px}}
@media (max-width:720px){.visit{padding:22px}.vday{grid-template-columns:1fr;gap:6px}}
.count{font-family:${DISPLAY};font-size:clamp(34px,5vw,60px);line-height:1;color:${C.muted}}
.fchips{display:flex;gap:8px;overflow-x:auto;scrollbar-width:none;margin:-8px 0 24px;padding-bottom:4px}
.fchips::-webkit-scrollbar{display:none}
.fchips a{flex:none;display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border-radius:999px;border:1px solid ${C.border};background:${C.card};text-decoration:none;font-weight:700}
.fchips a[aria-current]{background:${C.brown};border-color:${C.brown};color:${C.cream}}
.petgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:18px}
.pet{display:flex;flex-direction:column;text-decoration:none;background:${C.card};border:1px solid ${C.border};border-radius:${r + 4}px;overflow:hidden;transition:transform .25s ease,box-shadow .25s ease}
.pet:hover{transform:translateY(-3px);box-shadow:0 16px 36px ${SHADE}}
.pim{position:relative;aspect-ratio:4/5;background:${C.sand};display:flex;align-items:center;justify-content:center;overflow:hidden}
.pim img{width:100%;height:100%;object-fit:cover;transition:transform .6s cubic-bezier(.2,.7,.2,1)}
.pet:hover .pim img{transform:scale(1.04)}
.pim>span[aria-hidden]{font-family:${DISPLAY};font-size:72px;color:${C.muted}}
.badge{position:absolute;left:12px;top:12px;background:${s.accent};color:${s.accentText};border-radius:999px;padding:4px 12px;font-weight:900;font-size:13px}
.badge.dim{background:${C.brown};color:${C.cream}}
.pin{padding:16px 18px 18px}
.pin h3{font-family:${DISPLAY};font-weight:var(--tw);font-size:24px;margin:0}
.pin p{margin:2px 0 10px;color:${C.muted};font-size:15px}
.pin .chips,.pd-side .chips{display:flex;flex-wrap:wrap;gap:6px}
.chip.hot{background:${s.accent};color:${s.accentText}}
.pd{padding-top:24px}
.back{display:inline-flex;align-items:center;min-height:44px;font-weight:700;text-decoration:none;color:${C.muted}}
.pd-grid{display:grid;grid-template-columns:minmax(0,1.45fr) minmax(0,1fr);gap:40px;align-items:start;margin-top:8px}
.board{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
.board a{display:block;position:relative;border-radius:${r + 6}px;overflow:hidden;background:${C.sand}}
.board img{width:100%;height:100%;object-fit:cover;display:block}
.board .b0{grid-column:1/-1;aspect-ratio:16/10}
.board .bt{aspect-ratio:4/3}
.board.n2 .bt{grid-column:1/-1;aspect-ratio:16/10}
.board.n3{grid-template-columns:repeat(2,1fr)}
.board.n0{grid-template-columns:1fr;aspect-ratio:16/10;background:${s.hero};border-radius:${r + 6}px;align-items:center;justify-items:center}
.board.n0 span{font-family:${DISPLAY};font-size:120px;color:${C.muted}}
.more{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:12px;background:rgba(59,36,27,.55);color:${C.cream};font-weight:900;font-size:17px}
.pd-side{display:flex;flex-direction:column;gap:14px;position:sticky;top:88px}
.pd-side h1{margin:0;font-size:clamp(44px,6vw,72px);max-width:none}
.pd-facts{margin:-4px 0 0;color:${C.muted};font-size:19px;font-weight:700}
.pd-side .actions{margin-top:4px}
.card h2.sm{font-family:${DISPLAY};font-size:24px;letter-spacing:0;margin:0 0 8px}
.pd-dl{margin:12px 0 0}
.pd-dl div{display:flex;justify-content:space-between;gap:16px;padding:10px 0;border-top:1px solid ${C.border}}
.pd-dl dt{color:${C.muted};font-weight:700}
.pd-dl dd{margin:0;font-weight:900;text-align:right}
.checks{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.checks li{display:flex;gap:10px;align-items:center;font-weight:700}
.checks li::before{content:"✓";display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:50%;background:${s.hero};font-weight:900;flex:none}
.shelter{display:flex;flex-direction:column;gap:2px;margin:0 0 12px}
.shelter span{color:${C.muted}}
.pd-story .reveal p{font-size:clamp(18px,1.8vw,21px);line-height:1.6;max-width:62ch;margin:0 0 16px}
.pd-all{columns:3 260px;column-gap:12px}
.pd-all img{width:100%;border-radius:${r}px;margin:0 0 12px;break-inside:avoid;display:block}
.svc-big{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:14px}
.svc-big .svc{min-height:280px;border-radius:${r + 8}px;padding:30px}
.svc-big .svc:nth-child(3n+1){background:${s.hero};border-color:transparent}
.svc-big .svc h3{font-size:30px;margin-top:auto}
.svc-big .svc .chips{margin-bottom:0}
.sh-hero{padding:32px 0 20px}
.sh-id{display:flex;gap:22px;align-items:center}
.sh-logo{width:96px;height:96px;border-radius:28px;flex:none;background:${s.hero};display:flex;align-items:center;justify-content:center;overflow:hidden;box-shadow:0 10px 30px ${SHADE}}
.sh-logo img{width:100%;height:100%;object-fit:cover}
.sh-logo span{font-family:${DISPLAY};font-size:48px;color:${C.brown}}
.l-jugueton .sh-hero h1{font-size:clamp(36px,5vw,64px);margin-top:4px;max-width:none}
.sh-tx .kicker,.sh-tx .lede{font-size:18px;margin-top:6px;color:${C.muted};max-width:60ch}
.sh-pills{display:flex;flex-wrap:wrap;gap:8px;margin-top:20px}
.pill{display:inline-flex;align-items:center;gap:6px;min-height:40px;padding:0 14px;border-radius:999px;background:${C.card};border:1px solid ${C.border};font-weight:700;font-size:15px;text-decoration:none}
.sh-bar{position:sticky;top:68px;z-index:15;background:${GLASS};-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px);border-bottom:1px solid ${C.border};padding:12px 0}
.sh-search{display:flex;gap:8px}
.sh-search input{flex:1;min-width:0;min-height:48px;border-radius:999px;border:1px solid ${C.border};background:${C.card};padding:0 20px;font:inherit;font-size:16px;color:${C.brown}}
.sh-search input:focus-visible{outline:2px solid ${C.brown};outline-offset:1px}
.sh-cats{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;margin-top:10px}
.sh-cats::-webkit-scrollbar{display:none}
.sh-cats a{flex:none;display:inline-flex;align-items:center;min-height:40px;padding:0 16px;border-radius:999px;font-weight:700;text-decoration:none;background:${C.sand}}
.sh-cats a:hover{background:${C.brown};color:${C.cream}}
.sh-sec{padding-top:40px;scroll-margin-top:150px}
.sh-h{display:flex;align-items:baseline;gap:12px;margin-bottom:16px}
.sh-h h2{font-size:clamp(28px,3.4vw,40px)}
.sh-h span{color:${C.muted};font-weight:700}
.sh-h a{margin-left:auto;font-weight:700;white-space:nowrap}
.pc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:14px}
.pc{display:flex;flex-direction:column;background:${C.card};border:1px solid ${C.border};border-radius:${r}px;overflow:hidden}
.pc-im{position:relative;aspect-ratio:1;background:${C.card};display:flex;align-items:center;justify-content:center;overflow:hidden}
.pc-im img{width:100%;height:100%;object-fit:contain;padding:10px}
.pc-im>span[aria-hidden]{font-family:${DISPLAY};font-size:56px;color:${C.muted}}
.pc-in{padding:12px 14px 14px;display:flex;flex-direction:column;flex:1}
.pc-b{margin:0;color:${C.muted};font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:.04em}
.pc h3{font-family:inherit;font-weight:700;font-size:16px;line-height:1.3;margin:2px 0 10px;letter-spacing:0;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:2.6em}
.pc-f{margin-top:auto;display:flex;align-items:center;justify-content:space-between;gap:8px}
.pc-f .price{font-size:20px}
.pc-add{display:inline-flex;align-items:center;min-height:40px;padding:0 14px;border-radius:999px;background:${s.accent};color:${s.accentText};font-weight:900;font-size:14px;text-decoration:none}
.mosaic{display:grid;grid-template-columns:1.2fr 1fr;grid-template-rows:1fr 1fr;gap:12px;height:min(520px,60vw);text-decoration:none}
.mosaic img{width:100%;height:100%;object-fit:cover;border-radius:${r + 10}px;display:block;min-height:0}
.mosaic img:first-child{grid-row:1/-1}
.mosaic.m2{grid-template-rows:1fr}
.sh-cats a[aria-current]{background:${C.brown};color:${C.cream}}
.svc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:14px}
.sv{background:${C.card};border:1px solid ${C.border};border-radius:${r}px;padding:22px;display:flex;flex-direction:column;gap:6px}
.sv h3{font-size:22px;margin:0}
.sv p{margin:0;color:${C.muted}}
.sv-f{margin-top:auto;padding-top:12px;display:flex;align-items:center;gap:10px}
.sv-f .btn{margin-left:auto}
.price,.chip,.pill,.pill *,.pc-add,.btn,.sh-cats a,.sh-h a{white-space:nowrap}
.sv-f{flex-wrap:wrap}
.gal{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));grid-auto-rows:220px;gap:12px}
.gal a{display:block;border-radius:${r}px;overflow:hidden;background:${s.hero}}
.gal img{width:100%;height:100%;object-fit:cover;display:block;transition:transform .6s cubic-bezier(.2,.7,.2,1)}
.gal a:hover img{transform:scale(1.03)}
.gal a:first-child{grid-column:span 2;grid-row:span 2}
.gal.g1{grid-template-columns:1fr;grid-auto-rows:min(460px,56vw)}
.gal.g1 a:first-child{grid-column:auto;grid-row:auto}
.gal.g2{grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-rows:340px}
.gal.g2 a:first-child{grid-column:auto;grid-row:auto}
.gal.g3{grid-template-columns:2fr 1fr}
.gal.g3 a:first-child{grid-column:auto}
.sh-cover{aspect-ratio:4/1;border-radius:${r + 10}px;overflow:hidden;margin-bottom:18px;background:${s.hero}}
.sh-cover img{width:100%;height:100%;object-fit:cover;display:block}
.sh-cover+.sh-id{position:relative;padding-left:24px}
.sh-cover+.sh-id .sh-logo{border:4px solid ${s.page};margin-top:-66px;align-self:flex-start}
.sh-book{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:24px;align-items:start}
.sh-visit{position:sticky;top:92px}
.sh-visit .visit{width:100%}
.svc-grid.one{grid-template-columns:1fr}
.sh-main{display:flex;flex-direction:column;gap:14px}
.sh-steps{background:${s.soft};border-radius:${r + 6}px;padding:26px 28px}
.sh-steps h3{font-family:${DISPLAY};font-weight:var(--tw);font-size:26px;margin:0 0 14px}
.sh-steps ol{list-style:none;margin:0;padding:0;display:grid;gap:14px}
.sh-steps li{display:flex;gap:14px;align-items:flex-start}
.sh-steps .sn{flex:none;display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:50%;background:${C.brown};color:${C.cream};font-weight:900}
.sh-steps b{font-size:17px}
.sh-steps p{margin:2px 0 0;color:${C.muted};font-size:15px}
.sh-book .sv{padding:26px 28px;border-left:6px solid ${s.accent}}
.sh-book .sv h3{font-size:26px}
@media (max-width:860px){.sh-book{grid-template-columns:1fr}.sh-visit{position:static}}
@media (max-width:860px){.pd-grid{grid-template-columns:1fr;gap:24px}.pd-side{position:static}}
@media (max-width:720px){.petgrid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.pin{padding:12px}.pin h3{font-size:20px}.pc-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.gal,.gal.g3{grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-rows:150px;gap:8px}.gal a:first-child,.gal.g3 a:first-child{grid-column:span 2;grid-row:span 2}.gal.g1{grid-template-columns:1fr;grid-auto-rows:240px}.gal.g2{grid-auto-rows:200px}.gal.g1 a:first-child,.gal.g2 a:first-child{grid-column:auto;grid-row:auto}.sh-cover{aspect-ratio:2/1;margin:0 -18px 0;border-radius:0}.sh-cover+.sh-id{padding-left:0}.sh-cover+.sh-id .sh-logo{margin-top:-40px}.pc-in{padding:10px 12px 12px}.pc-f{flex-direction:column;align-items:stretch;gap:8px}.pc-f .price{font-size:19px}.pc-add{justify-content:center;min-height:42px}.sh-cats{margin:10px -18px 0;padding:0 18px;scroll-padding:0 18px}.sh-cats a{min-height:38px;padding:0 14px}.sh-id{flex-direction:column;gap:14px;align-items:flex-start}.l-jugueton .sh-hero h1{margin-top:0}.sh-h{flex-wrap:wrap;align-items:center;row-gap:4px}.sh-h h2{flex:1 1 100%;font-size:28px}.sh-h span{font-size:15px}.sh-logo{width:56px;height:56px;border-radius:16px}.sh-logo span{font-size:30px}.l-jugueton .sh-hero h1{font-size:36px}.sh-pills{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;margin:16px -18px 0;padding:0 18px}.sh-pills .pill{flex:none}.sh-bar{top:60px}.sh-search .btn{display:none}.board{gap:8px}.svc-big{grid-template-columns:1fr}.svc-big .svc{min-height:0}}`;
}

function stars(rating) {
  const n = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
  return `<span class="stars" aria-hidden="true">${"★".repeat(n)}${"☆".repeat(5 - n)}</span>`;
}

function hoursTable(location, t) {
  const days = readHours(location?.hours_json);
  if (days.length === 0) return "";
  const rows = days
    .map((d) => {
      const value = d.closed ? t.closed : d.allDay ? t.allDay : d.ranges.map((r) => `${r.open}–${r.close}`).join(", ");
      return `<tr><td>${escapeHtml(t.days[d.day])}</td><td>${escapeHtml(value)}</td></tr>`;
    })
    .join("");
  return `<table class="hours">${rows}</table>`;
}

// A two-tone section heading: [plain, accent].
const heading = (pair) => `<h2 class="reveal">${escapeHtml(pair[0])} <span class="a">${escapeHtml(pair[1])}</span></h2>`;
const ARROW = `<span class="arrow" aria-hidden="true">→</span>`;

function mapUrlFor(provider, loc, i) {
  return (
    (i === 0 ? safeUrl(provider.google_maps_url) : null) ||
    (loc ? googleMapsUrl({ lat: loc.lat, lng: loc.lng, address: loc.address }) : null)
  );
}

// Free appointments (lib/sites/openSlots.js: { time_zone, slots: [{ start }] }, the next 7 days) → the first few days,
// each with its first few local times: [{ date, label: "Hoy" | "Mañana" | "Lun 14", times: ["09:00", …] }].
export function slotDays(open, t, { now = new Date(), maxDays = 3, perDay = 4 } = {}) {
  if (!open || !Array.isArray(open.slots) || open.slots.length === 0) return [];
  let fmt;
  try {
    fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: open.time_zone || "America/Argentina/Buenos_Aires",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
      weekday: "short",
    });
  } catch {
    return [];
  }
  const parts = (d) => Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
  const dateOf = (x) => `${x.year}-${x.month}-${x.day}`;
  const today = dateOf(parts(now));
  const tomorrow = dateOf(parts(new Date(now.getTime() + 86400000)));
  const days = [];
  for (const slot of open.slots) {
    const d = new Date(slot?.start);
    if (Number.isNaN(d.getTime()) || d < now) continue;
    const x = parts(d);
    const date = dateOf(x);
    let day = days.find((y) => y.date === date);
    if (!day) {
      if (days.length >= maxDays) break;
      const wd = String(x.weekday).toLowerCase().slice(0, 3);
      const label = date === today ? t.today : date === tomorrow ? t.tomorrow : `${t.daysShort[wd] ?? wd} ${Number(x.day)}`;
      day = { date, label, times: [] };
      days.push(day);
    }
    if (day.times.length < perDay) day.times.push(`${x.hour}:${x.minute}`);
  }
  return days;
}

// ─── Adoption (shelters) ─────────────────────────────────────────────────────────────────────────────────────────

export const PET_FILTERS = ["all", "small", "medium", "large", "kids", "foster", "urgent"];

export function filterPets(pets, filter) {
  switch (filter) {
    case "small":
    case "medium":
      return pets.filter((p) => p.size === filter);
    case "large":
      return pets.filter((p) => p.size === "large" || p.size === "xlarge");
    case "kids":
      return pets.filter((p) => p.good_with_kids === true);
    case "foster":
      return pets.filter((p) => p.placement_type === "foster" || p.placement_type === "both");
    case "urgent":
      return pets.filter((p) => p.is_urgent === true);
    default:
      return pets;
  }
}

function petAge(p, t) {
  const y = Number(p.age_years) || 0;
  const m = Number(p.age_months) || 0;
  if (y > 0) return y === 1 ? t.ageYear : fillCopy(t.ageYears, { n: y });
  if (m > 0) return m === 1 ? t.ageMonth : fillCopy(t.ageMonths, { n: m });
  return null;
}
const petFacts = (p, t) => [t.sex[p.gender] ?? null, petAge(p, t), t.sizes[p.size] ?? null].filter(Boolean);
const petTraits = (p, t) =>
  [
    p.vaccination_status === "up_to_date" ? t.vaxUpToDate : p.vaccination_status === "partial" ? t.vaxPartial : null,
    p.good_with_kids === true ? t.goodKids : null,
    p.good_with_dogs === true ? t.goodDogs : null,
    p.good_with_cats === true ? t.goodCats : null,
  ].filter(Boolean);
const petPhotos = (p) => (Array.isArray(p.photo_urls) ? p.photo_urls : [p.photo_url]).map(safeUrl).filter(Boolean).slice(0, 6);
const initialOf = (name) => escapeHtml(Array.from(String(name ?? "").trim())[0] ?? "");

// ─── Shop catalogue ─────────────────────────────────────────────────────────────────────────────────────────────

function categoryLabel(category, t) {
  const key = String(category ?? "").trim().toLowerCase();
  if (!key) return t.otherCategory;
  return t.categories[key] ?? key.charAt(0).toUpperCase() + key.slice(1);
}
function slugify(text) {
  return (
    String(text)
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "otros"
  );
}
// Products grouped by category in catalogue order (featured first, as loaded): [[label, products], …].
export function groupProducts(products, t) {
  const groups = new Map();
  for (const p of products) {
    const label = categoryLabel(p.category, t);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(p);
  }
  return [...groups];
}
// A plain substring search over name, brand, category and description (server-side, no client script).
export function searchProducts(products, query) {
  const q = String(query ?? "").trim().toLowerCase();
  if (!q) return products;
  return products.filter((p) => [p.name, p.brand, p.category, p.description].filter(Boolean).join(" ").toLowerCase().includes(q));
}

// model: { provider, site, locations, services, products, reviews, pets }
// opts: { lang, url (canonical, no query), bookUrl, preview }
export function renderSiteHtml(model, opts = {}) {
  const lang = siteLang(opts.lang);
  const t = SITE_COPY[lang];
  const { provider, site = {}, locations = [], services = [], products = [], reviews = [] } = model;
  const theme = SITE_THEMES.includes(site.theme) ? site.theme : "calido";
  const url = opts.url ?? "";
  const type = t.types[typeKey(provider.provider_type)];
  const location = locations[0];
  const title = `${provider.name} · ${type}`;
  const description = siteDescription(model, lang);
  const cover = safeUrl(provider.cover_image_url);
  const logo = safeUrl(provider.logo_url);
  const wa = waLink(site.whatsapp);
  const tel = telLink(location?.phone);
  const bookUrl = safeUrl(opts.bookUrl);
  const canBook = Boolean(bookUrl && services.length > 0);
  const rating = ratingText(provider, t);
  const otherLang = lang === "es" ? "en" : "es";
  const otherHref = otherLang === "en" ? "?lang=en" : "?lang=es";
  const mapUrl = mapUrlFor(provider, location, 0);
  const reviewsWithText = reviews.filter((r) => r.body);
  const aboutText = site.about || provider.bio;
  const link = (href, extra = "") => `href="${escapeHtml(href)}"${extra}`;
  const minPrice = (() => {
    const all = services.map((x) => Number(x.price_cents)).filter((n) => Number.isFinite(n) && n > 0);
    return all.length > 0 ? formatPrice(Math.min(...all), lang) : null;
  })();
  // A plain, true first line when the business has not written a tagline: what it is and where.
  const ledeKind =
    Array.isArray(model.pets) && model.pets.length > 0 ? "Shelter" : products.length > 0 && services.length === 0 ? "Shop" : "";
  const lede = site.tagline
    ? null
    : fillCopy(location?.address ? t[`lede${ledeKind}`] : t[`lede${ledeKind}NoPlace`], { type, place: String(location?.address ?? "").trim() });

  // ── Calls to action, best first: book, WhatsApp, call.
  const ctas = [
    canBook ? { href: bookUrl, label: t.book, short: t.bookShort } : null,
    wa ? { href: wa, label: t.whatsapp, short: t.whatsappShort, rel: ' rel="noopener"' } : null,
    tel ? { href: tel, label: t.call, short: t.call } : null,
  ].filter(Boolean);
  const actions = ctas
    .map((c, i) => `<a class="btn ${i === 0 ? "primary" : "ghost"}" ${link(c.href, c.rel ?? "")}>${escapeHtml(c.label)}</a>`)
    .join("");

  // ── "Your visit": the next real free appointments, where, and the starting price, with the main action. It fills
  // the hero when there is no cover photo, and gets its own band under the hero when there is one.
  const days = slotDays(opts.openSlots, t, { now: opts.now ?? new Date() });
  const slotHref = canBook ? bookUrl : null;
  const visitFacts = [location?.address ? [t.where, location.address] : null, minPrice ? [t.from, minPrice] : null].filter(Boolean);
  const visitCard =
    days.length > 0 || visitFacts.length > 0
      ? `<aside class="visit" aria-label="${escapeHtml(t.visitHead)}"><p class="vh">${escapeHtml(t.visitHead)}</p>${
          days.length > 0
            ? `<p class="vl">${escapeHtml(t.nextSlots)}</p><div class="vdays">${days
                .map(
                  (d) =>
                    `<div class="vday"><b>${escapeHtml(d.label)}</b><div class="vtimes">${d.times
                      .map((x) => (slotHref ? `<a href="${escapeHtml(slotHref)}">${escapeHtml(x)}</a>` : `<span>${escapeHtml(x)}</span>`))
                      .join("")}</div></div>`,
                )
                .join("")}</div>`
            : ""
        }${
          visitFacts.length > 0
            ? `<dl class="vfacts">${visitFacts.map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`).join("")}</dl>`
            : ""
        }${ctas[0] ? `<a class="btn primary" ${link(ctas[0].href, ctas[0].rel ?? "")}>${escapeHtml(ctas[0].label)}</a>` : ""}</aside>`
      : "";
  const visitBandFor = (inHero) => (visitCard && !inHero ? `<section class="vband"><div class="wrap">${visitCard}</div></section>` : "");

  // ── How booking works (only when the site can send people to book).
  const stepsHtml = canBook
    ? `<section id="como-reservar"><div class="wrap"><div class="head">${heading(t.stepsHead)}</div><ol class="sgrid">${t.steps
        .map(
          ([h, p], i) =>
            `<li class="step reveal"><span class="sn" aria-hidden="true">${i + 1}</span><h3>${escapeHtml(h)}</h3><p>${escapeHtml(p)}</p></li>`,
        )
        .join("")}</ol></div></section>`
    : "";

  // ── Questions answered from the listing itself (address, days, prices, booking, contact): nothing invented.
  const faq = [];
  if (location?.address) faq.push([t.faqWhere, location.address]);
  const openDays = readHours(location?.hours_json).filter((d) => !d.closed);
  if (openDays.length > 0) {
    faq.push([
      t.faqHours,
      openDays
        .map((d) => `${t.days[d.day]}: ${d.allDay ? t.allDay : d.ranges.map((x) => `${x.open}–${x.close}`).join(", ")}`)
        .join(" · "),
    ]);
  }
  for (const svc of services.slice(0, 3)) {
    const price = formatPrice(svc.price_cents, lang);
    if (price) {
      faq.push([
        fillCopy(t.faqPrice, { service: svc.name }),
        `${price}${svc.duration_min ? ` · ${fillCopy(t.lasts, { n: svc.duration_min })}` : ""}`,
      ]);
    }
  }
  if (canBook) faq.push([t.faqBook, t.faqBookA + (wa ? t.faqBookWa : "")]);
  const contact = [location?.phone ? `${t.phone}: ${location.phone}` : null, site.whatsapp ? `${t.whatsappShort}: ${site.whatsapp}` : null].filter(
    Boolean,
  );
  if (contact.length > 0) faq.push([t.faqContact, contact.join(" · ")]);
  const faqHtml =
    faq.length >= 2
      ? `<section id="preguntas"><div class="wrap faq"><div>${heading(t.faqHead)}</div><div class="qs">${faq
          .map(([q, a]) => `<details class="q reveal"><summary>${escapeHtml(q)}</summary><p>${escapeHtml(a)}</p></details>`)
          .join("")}</div></div></section>`
      : "";
  const ledeHtml = lede ? `<p class="lede in3">${escapeHtml(lede)}</p>` : "";

  // ── Links inside the site keep the language.
  const sitePath = `/sitio/${provider.slug}`;
  const qs = (params = []) => {
    const all = [lang === "en" ? "lang=en" : "", ...params].filter(Boolean);
    return all.length ? `?${all.join("&")}` : "";
  };

  // ── Adoption: pet cards with the facts adopters filter by, filters as plain links (?f=…), each card opens the pet.
  const pets = Array.isArray(model.pets) ? model.pets : [];
  const petFilter = PET_FILTERS.includes(opts.petFilter) ? opts.petFilter : "all";
  const adoptHref = bookUrl || wa || null;
  const chipList = (items) => items.map((x) => `<span class="chip">${escapeHtml(x)}</span>`).join("");
  const petCard = (p) => {
    const img = petPhotos(p)[0];
    return `<a class="pet reveal" href="${escapeHtml(`${sitePath}/adoptar/${Number(p.id)}${qs()}`)}" aria-label="${escapeHtml(
      fillCopy(t.meet, { name: p.name }),
    )}"><div class="pim">${img ? `<img src="${escapeHtml(img)}" alt="" loading="lazy">` : `<span aria-hidden="true">${initialOf(p.name)}</span>`}${
      p.is_urgent ? `<span class="badge">${escapeHtml(t.urgent)}</span>` : ""
    }</div><div class="pin"><h3>${escapeHtml(p.name)}</h3><p>${escapeHtml(petFacts(p, t).join(" · "))}</p>${
      petTraits(p, t).length ? `<div class="chips">${chipList(petTraits(p, t).slice(0, 2))}</div>` : ""
    }</div></a>`;
  };
  const shownPets = filterPets(pets, petFilter);
  const usedFilters = PET_FILTERS.filter((f) => f === "all" || filterPets(pets, f).length > 0);
  const adoptHtml =
    pets.length === 0
      ? ""
      : `<section id="adoptar"><div class="wrap"><div class="head">${heading(t.adoptHead)}<span class="count">${pets.length}</span></div>${
          usedFilters.length > 2
            ? `<nav class="fchips" aria-label="${escapeHtml(t.adoptNav)}">${usedFilters
                .map(
                  (f) =>
                    `<a href="${escapeHtml(`${sitePath}${qs(f === "all" ? [] : [`f=${f}`])}`)}#adoptar"${f === petFilter ? ' aria-current="true"' : ""}>${escapeHtml(
                      t.filters[f],
                    )}</a>`,
                )
                .join("")}</nav>`
            : ""
        }${shownPets.length ? `<div class="petgrid">${shownPets.map(petCard).join("")}</div>` : `<p class="empty">${escapeHtml(t.noPetsFilter)}</p>`}</div></section>`;

  // ── Nav
  const anchors = [
    pets.length > 0 ? ["#adoptar", t.adoptNav] : null,
    services.length > 0 ? ["#servicios", t.services] : null,
    products.length > 0 ? ["#productos", t.products] : null,
    ["#resenas", t.reviews],
    location ? ["#horarios", t.hours] : null,
    aboutText ? ["#nosotros", t.about] : null,
  ].filter(Boolean);
  const nav = `<nav class="nav" aria-label="${escapeHtml(provider.name)}"><div class="wrap navin"><a class="brand" href="#top">${
    logo ? `<img src="${escapeHtml(logo)}" alt="">` : ""
  }<span>${escapeHtml(provider.name)}</span></a><div class="links">${anchors
    .map(([href, label]) => `<a href="${href}">${escapeHtml(label)}</a>`)
    .join("")}</div><div class="navend">${
    opts.preview ? "" : `<a class="lang" href="${otherHref}" hreflang="${otherLang}">${escapeHtml(t.language)}</a>`
  }${ctas[0] ? `<a class="btn primary sm" ${link(ctas[0].href, ctas[0].rel ?? "")}>${escapeHtml(canBook ? t.navBook : ctas[0].short)}</a>` : ""}</div></div></nav>`;

  // ── Hero cards: a big photo (or accent) card for the services, a soft card for directions, then small tiles.
  const prices = services.map((s) => Number(s.price_cents)).filter((n) => Number.isFinite(n) && n > 0);
  const countText = services.length === 1 ? t.servicesCountOne : fillCopy(t.servicesCount, { n: services.length });
  const fromText = prices.length > 0 ? ` · ${fillCopy(t.fromPrice, { price: formatPrice(Math.min(...prices), lang) })}` : "";
  const bigCards = [];
  if (services.length > 0 || cover) {
    const inner = `<p class="t">${escapeHtml(t.servicesHead[0])}<br><em>${escapeHtml(t.servicesHead[1])}</em></p><p class="s"><span>${
      services.length > 0 ? escapeHtml(countText + fromText) : ""
    }</span>${services.length > 0 ? ARROW : ""}</p>`;
    const tag = services.length > 0 ? `a href="#servicios"` : "div";
    const end = services.length > 0 ? "a" : "div";
    bigCards.push(
      cover
        ? `<${tag} class="big photo in4"><img src="${escapeHtml(cover)}" alt="" fetchpriority="high">${inner}</${end}>`
        : `<${tag} class="big accent in4">${inner}</${end}>`,
    );
  }
  if (location?.address) {
    const inner = `<p class="t">${escapeHtml(t.directions)}<br><em>${escapeHtml(location.address)}</em></p><p class="s"><span></span>${mapUrl ? ARROW : ""}</p>`;
    bigCards.push(
      mapUrl
        ? `<a class="big soft in4" href="${escapeHtml(mapUrl)}" rel="noopener">${inner}</a>`
        : `<div class="big soft in4">${inner}</div>`,
    );
  }
  const tiles = [
    rating ? ["#resenas", t.reviews, `${stars(provider.avg_rating)} ${escapeHtml(rating)}`] : null,
    location && readHours(location.hours_json).length > 0 ? ["#horarios", t.hours, ""] : null,
    products.length > 0 ? ["#productos", t.products, ""] : null,
    wa ? [wa, t.whatsappShort, escapeHtml(site.whatsapp), ' rel="noopener"'] : null,
  ]
    .filter(Boolean)
    .filter((_, i, all) => all.length >= 2)
    .map(
      ([href, label, sub, rel = ""]) =>
        `<a class="tile reveal" href="${escapeHtml(href)}"${rel}><span>${escapeHtml(label)}${sub ? `<small>${sub}</small>` : ""}</span>${ARROW}</a>`,
    )
    .join("");

  const mosaicPhotos = pets.map((p) => petPhotos(p)[0]).filter(Boolean).slice(0, 3);
  const mosaic =
    !cover && mosaicPhotos.length >= 2
      ? `<a class="mosaic m${mosaicPhotos.length}" href="#adoptar" aria-label="${escapeHtml(t.adoptNav)}">${mosaicPhotos
          .map((src, i) => `<img src="${escapeHtml(src)}" alt=""${i === 0 ? ' fetchpriority="high"' : ' loading="lazy"'}>`)
          .join("")}</a>`
      : "";
  const heroSplit = !cover && Boolean(mosaic || visitCard);
  const hero = `<header class="hero" id="top"><div class="wrap${heroSplit ? " hsplit" : ""}">${heroSplit ? `<div class="htext">` : ""}
<p class="eyebrow in1"><span>${escapeHtml(type)}</span>${
    rating ? `<span class="dot" aria-hidden="true"></span><span>${stars(provider.avg_rating)} ${escapeHtml(rating)}</span>` : ""
  }</p>
<div class="in2"><h1>${escapeHtml(provider.name)}</h1></div>
${site.tagline ? `<p class="kicker in3">${escapeHtml(site.tagline)}</p>` : ""}${ledeHtml}
${actions ? `<div class="actions in3">${actions}</div>` : ""}
${heroSplit ? `</div><div class="in4">${mosaic || visitCard}</div></div><div class="wrap">` : ""}${!heroSplit && bigCards.length ? `<div class="cards">${bigCards.join("")}</div>` : ""}
${tiles ? `<div class="tiles">${tiles}</div>` : ""}
</div></header>`;

  // ── A moving strip of what the business does (three or more services).
  const marquee =
    services.length >= 3
      ? `<div class="marquee"><div class="mtrack">${[0, 1]
          .map(
            (copy) =>
              `<div${copy ? ' aria-hidden="true"' : ""}>${services
                .slice(0, 12)
                .map((s) => `<span>${escapeHtml(s.name)}</span>`)
                .join("")}</div>`,
          )
          .join("")}</div></div>`
      : "";

  const servicesHtml =
    services.length === 0
      ? ""
      : `<section id="servicios"><div class="wrap"><div class="head">${heading(t.servicesHead)}</div><div class="svc-big">${services
          .map((s) => {
            const price = formatPrice(s.price_cents, lang);
            return `<article class="card svc reveal"><div class="chips">${
              s.duration_min ? `<span class="chip">${escapeHtml(fillCopy(t.minutes, { n: s.duration_min }))}</span>` : ""
            }</div><h3>${escapeHtml(s.name)}</h3>${s.description ? `<p>${escapeHtml(s.description)}</p>` : ""}<div class="foot"><span class="price">${escapeHtml(
              price ?? t.priceFrom,
            )}</span>${canBook ? `<a class="btn primary sm" href="${escapeHtml(bookUrl)}">${escapeHtml(t.bookService)}</a>` : ""}</div></article>`;
          })
          .join("")}</div></div></section>`;

  const productsHtml =
    products.length === 0
      ? ""
      : `<section id="productos"><div class="wrap"><div class="head">${heading(t.productsHead)}</div><div class="rail" tabindex="0" aria-label="${escapeHtml(
          t.products,
        )}">${products
          .map((p) => {
            const img = safeUrl(p.image_url);
            return `<article class="card product reveal">${
              img ? `<img src="${escapeHtml(img)}" alt="${escapeHtml(p.name)}" loading="lazy">` : ""
            }<div class="in">${p.brand ? `<p class="type">${escapeHtml(p.brand)}</p>` : ""}<h3>${escapeHtml(p.name)}</h3>${
              p.description ? `<p>${escapeHtml(p.description)}</p>` : ""
            }<div class="meta"><span class="price">${escapeHtml(formatPrice(p.price_cents, lang) ?? "")}</span>${
              p.in_stock === true ? `<span class="chip">${escapeHtml(t.inStock)}</span>` : ""
            }</div></div></article>`;
          })
          .join("")}</div></div></section>`;

  const reviewsHtml = `<section id="resenas"><div class="wrap"><div class="head">${heading(t.reviewsHead)}</div>${
    reviewsWithText.length === 0
      ? `<p class="empty reveal">${escapeHtml(t.noReviews)}</p>`
      : `<div class="${rating ? "reviews" : ""}">${
          rating
            ? `<div class="score reveal"><b>${escapeHtml(
                Number(provider.avg_rating).toFixed(1).replace(".", lang === "en" ? "." : ","),
              )}</b>${stars(provider.avg_rating)}<p>${escapeHtml(rating)}</p></div>`
            : ""
        }<div class="rgrid">${reviewsWithText
          .map(
            (r) =>
              `<figure class="card review reveal"><blockquote>${stars(r.rating)}<p>${escapeHtml(r.body)}</p></blockquote><figcaption>${escapeHtml(
                t.reviewer,
              )}</figcaption></figure>`,
          )
          .join("")}</div></div>`
  }</div></section>`;

  const locationHtml = (loc, i) => {
    const locTel = telLink(loc.phone);
    const locMap = mapUrlFor(provider, loc, i);
    const table = hoursTable(loc, t);
    return `<div class="place">${locations.length > 1 && loc.name ? `<h3>${escapeHtml(loc.name)}</h3>` : ""}<div class="pgrid">${
      table ? `<div class="card reveal">${table}</div>` : ""
    }<div class="card where reveal">${loc.address ? `<strong>${escapeHtml(loc.address)}</strong>` : ""}${
      loc.phone ? `<p>${escapeHtml(t.phone)}: <a href="${escapeHtml(locTel ?? "#")}">${escapeHtml(loc.phone)}</a></p>` : ""
    }${locMap ? `<a class="btn ghost sm" href="${escapeHtml(locMap)}" rel="noopener">${escapeHtml(t.map)}</a>` : ""}</div></div></div>`;
  };
  const hoursHtml = location
    ? `<section id="horarios"><div class="wrap"><div class="head">${heading(t.hoursHead)}</div>${locations.map(locationHtml).join("")}</div></section>`
    : "";

  // The photos the business posted on its storefront: one big, the rest around it (a board, like a shop's gallery).
  const galleryPhotos = (Array.isArray(model.photos) ? model.photos : []).map(safeUrl).filter(Boolean).slice(0, 7);
  const photosHtml =
    galleryPhotos.length === 0
      ? ""
      : `<section id="fotos-local"><div class="wrap"><div class="head">${heading(t.photosHead)}</div><div class="gal g${Math.min(galleryPhotos.length, 5)}">${galleryPhotos
          .map(
            (src, i) =>
              `<a href="${escapeHtml(src)}" rel="noopener"><img src="${escapeHtml(src)}" alt="${escapeHtml(
                fillCopy(t.photoOf, { n: i + 1, name: provider.name }),
              )}" loading="lazy"></a>`,
          )
          .join("")}</div></div></section>`;
  const aboutHtml = aboutText
    ? `<div class="band" id="nosotros"><div class="wrap story">${heading(t.aboutHead)}<div class="reveal">${String(aboutText)
        .split(/\n{2,}/)
        .map((p) => `<p>${escapeHtml(p.trim())}</p>`)
        .join("")}</div></div></div>`
    : "";

  const ctaHtml = actions
    ? `<section class="cta"><div class="wrap">${heading(t.ctaHead)}<p class="reveal">${escapeHtml(t.ctaSub)}</p><div class="actions reveal">${actions}</div></div></section>`
    : "";

  const social = [
    [safeUrl(provider.instagram_url), "Instagram"], // i18n-ok: brand name
    [safeUrl(provider.facebook_url), "Facebook"], // i18n-ok: brand name
    [safeUrl(provider.website_url), t.website],
    [mapUrl, t.map],
  ].filter(([href]) => href);
  const footer = `<footer><div class="wrap"><div class="fin"><div><p class="fname">${escapeHtml(provider.name)}</p>${
    location?.address ? `<p>${escapeHtml(location.address)}</p>` : ""
  }${location?.phone ? `<p>${escapeHtml(location.phone)}</p>` : ""}</div>${
    social.length
      ? `<nav aria-label="${escapeHtml(t.follow)}">${social
          .map(([href, label]) => `<a href="${escapeHtml(href)}" rel="noopener">${escapeHtml(label)}</a>`)
          .join("")}</nav>`
      : ""
  }</div><p class="made"><a href="https://www.pawpi.info" rel="noopener">${escapeHtml(t.madeWith)}</a>${
    opts.preview ? "" : ` · <a href="${otherHref}" hreflang="${otherLang}">${escapeHtml(t.language)}</a>`
  }</p></div></footer>`;

  // ── Phones: the two main actions stay within thumb reach.
  const mbar = ctas.length
    ? `<div class="mbar">${ctas
        .slice(0, 2)
        .map((c, i) => `<a class="btn ${i === 0 ? "primary" : "ghost"}" ${link(c.href, c.rel ?? "")}>${escapeHtml(c.short)}</a>`)
        .join("")}</div>`
    : "";

  // ── Layout-specific blocks (see layoutStyles).
  const stats = statsOf(model, t, lang);
  const statsRow = (cls) =>
    stats.map(([value, label]) => `<div class="${cls} reveal"><b>${escapeHtml(value)}</b><span>${escapeHtml(label)}</span></div>`).join("");
  let body;
  if (theme === "clinico") {
    const media = cover
      ? `<div class="ed-media in4"><img src="${escapeHtml(cover)}" alt="" fetchpriority="high">${
          rating ? `<div class="ed-chip"><b>${escapeHtml(stats[0][0])}</b>${stars(provider.avg_rating)} ${escapeHtml(rating)}</div>` : ""
        }</div>`
      : services.length >= 3 || !visitCard
        ? services.length === 0
          ? ""
          : `<div class="ed-media ed-menu in4"><p>${escapeHtml(t.menuHead)}</p><ul>${services
            .slice(0, 6)
            .map((s) => `<li><span>${escapeHtml(s.name)}</span><span>${escapeHtml(formatPrice(s.price_cents, lang) ?? "")}</span></li>`)
            .join("")}</ul></div>`
        : `<div class="ed-visit in4">${visitCard}</div>`;
    const edVisitInHero = !cover && services.length < 3 && Boolean(visitCard);
    const facts = [
      location?.address && !edVisitInHero ? [t.directions, location.address] : null,
      location?.phone ? [t.phone, location.phone] : null,
      site.whatsapp ? [t.whatsappShort, site.whatsapp] : null,
    ].filter(Boolean);
    const edHero = `<header class="hero" id="top"><div class="wrap ed-hero"><div class="ed-text">
<p class="eyebrow in1"><span>${escapeHtml(type)}</span></p>
<div class="in2"><h1>${escapeHtml(provider.name)}</h1></div>
${site.tagline ? `<p class="kicker in3">${escapeHtml(site.tagline)}</p>` : ""}${ledeHtml}
${actions ? `<div class="actions in3">${actions}</div>` : ""}
${facts.length ? `<div class="ed-facts in4">${facts.map(([k, v]) => `<span>${escapeHtml(k)}<b>${escapeHtml(v)}</b></span>`).join("")}</div>` : ""}
</div>${media}</div></header>`;
    const edServices =
      services.length === 0
        ? ""
        : `<section class="ed-band" id="servicios"><div class="wrap ed-split"><div>${heading(t.servicesHead)}<p class="ed-intro reveal">${escapeHtml(
            t.servicesIntro,
          )}</p></div><ol class="ed-list">${services
            .map((s, i) => {
              const price = formatPrice(s.price_cents, lang);
              return `<li class="ed-row reveal"><span class="ed-n">${String(i + 1).padStart(2, "0")}</span><div><h3>${escapeHtml(s.name)}</h3>${
                s.description ? `<p>${escapeHtml(s.description)}</p>` : ""
              }</div><div class="ed-end"><span class="price">${escapeHtml(price ?? t.priceFrom)}</span>${
                s.duration_min ? `<small>${escapeHtml(fillCopy(t.minutes, { n: s.duration_min }))}</small>` : ""
              }</div></li>`;
            })
            .join("")}</ol></div></section>`;
    const edStats = stats.length >= 2 ? `<div class="wrap"><div class="ed-stats">${statsRow("ed-stat")}</div></div>` : "";
    const [first, ...rest] = reviewsWithText;
    const edReviews = `<section id="resenas"><div class="wrap">${
      first
        ? `<figure class="ed-quote reveal"><span class="mark" aria-hidden="true">“</span><blockquote>${stars(first.rating)}<p>${escapeHtml(
            first.body,
          )}</p></blockquote><figcaption>${escapeHtml(t.reviewer)}</figcaption></figure>${
            rest.length
              ? `<div class="rgrid ed-more">${rest
                  .map(
                    (r) =>
                      `<figure class="card review reveal"><blockquote>${stars(r.rating)}<p>${escapeHtml(r.body)}</p></blockquote><figcaption>${escapeHtml(
                        t.reviewer,
                      )}</figcaption></figure>`,
                  )
                  .join("")}</div>`
              : ""
          }`
        : `<div class="head">${heading(t.reviewsHead)}</div><p class="empty reveal">${escapeHtml(t.noReviews)}</p>`
    }</div></section>`;
    const edAbout = aboutText
      ? `<section id="nosotros"><div class="wrap ed-about">${heading(t.aboutHead)}<div class="reveal">${String(aboutText)
          .split(/\n{2,}/)
          .map((p) => `<p>${escapeHtml(p.trim())}</p>`)
          .join("")}</div></div></section>`
      : "";
    const edCta = actions
      ? `<section class="ed-cta"><div class="wrap">${heading(t.ctaHead)}<p class="reveal">${escapeHtml(t.ctaSub)}</p><div class="actions reveal">${actions}</div></div></section>`
      : "";
    body = `${edHero}\n<main id="main">\n${adoptHtml}\n${visitBandFor(edVisitInHero)}\n${edServices}\n${edStats}\n${productsHtml}\n${photosHtml}\n${edReviews}\n${hoursHtml}\n${edAbout}\n${stepsHtml}\n${faqHtml}\n${edCta}\n</main>`;
  } else if (theme === "jugueton") {
    // Shop: a store header, a sticky search + category bar, then the catalogue as a dense grid by category
    // (Rappi / Farmacity pattern). Search is a plain GET form filtered on the server, so there is no client script.
    const q = String(opts.query ?? "").trim().slice(0, 60);
    const groups = groupProducts(products, t);
    const cat = groups.find(([label]) => slugify(label) === opts.category)?.[0] ?? null;
    const found = searchProducts(cat ? groups.find(([label]) => label === cat)[1] : products, q);
    const productCard = (p) => {
      const img = safeUrl(p.image_url);
      const price = formatPrice(p.price_cents, lang);
      const out = p.in_stock === false;
      return `<article class="pc reveal"><div class="pc-im">${
        img ? `<img src="${escapeHtml(img)}" alt="${escapeHtml(p.name)}" loading="lazy">` : `<span aria-hidden="true">${initialOf(p.name)}</span>`
      }${out ? `<span class="badge dim">${escapeHtml(t.outOfStock)}</span>` : ""}</div><div class="pc-in">${
        p.brand ? `<p class="pc-b">${escapeHtml(p.brand)}</p>` : ""
      }<h3>${escapeHtml(p.name)}</h3><div class="pc-f"><span class="price">${escapeHtml(price ?? "")}</span>${
        bookUrl && !out ? `<a class="pc-add" href="${escapeHtml(bookUrl)}">${escapeHtml(t.buy)}</a>` : ""
      }</div></div></article>`;
    };
    const pills = [
      rating ? `<span class="pill">${stars(provider.avg_rating)} ${escapeHtml(rating)}</span>` : "",
      products.length ? `<span class="pill">${escapeHtml(products.length === 1 ? t.productsCountOne : fillCopy(t.productsCount, { n: products.length }))}</span>` : "",
      location?.address
        ? mapUrl
          ? `<a class="pill" href="${escapeHtml(mapUrl)}" rel="noopener">${escapeHtml(location.address)}</a>`
          : `<span class="pill">${escapeHtml(location.address)}</span>`
        : "",
      wa ? `<a class="pill" href="${escapeHtml(wa)}" rel="noopener">${escapeHtml(t.whatsappShort)}</a>` : "",
    ].join("");
    const shHero = `<header class="hero sh-hero" id="top"><div class="wrap">${
      cover ? `<div class="sh-cover in1"><img src="${escapeHtml(cover)}" alt="" fetchpriority="high"></div>` : ""
    }<div class="sh-id in1"><div class="sh-logo">${
      logo ? `<img src="${escapeHtml(logo)}" alt="">` : `<span aria-hidden="true">${initialOf(provider.name)}</span>`
    }</div><div class="sh-tx"><p class="eyebrow"><span>${escapeHtml(type)}</span></p><h1>${escapeHtml(provider.name)}</h1>${
      site.tagline ? `<p class="kicker">${escapeHtml(site.tagline)}</p>` : ledeHtml
    }</div></div>${pills ? `<div class="sh-pills in2">${pills}</div>` : ""}${
      products.length === 0 && actions ? `<div class="actions in3">${actions}</div>` : ""
    }</div></header>`;
    const shBar =
      products.length === 0
        ? ""
        : `<div class="sh-bar"><div class="wrap"><form class="sh-search" role="search" method="get" action="${escapeHtml(sitePath)}">${
            lang === "en" ? '<input type="hidden" name="lang" value="en">' : ""
          }<input type="search" name="q" value="${escapeHtml(q)}" placeholder="${escapeHtml(fillCopy(t.searchIn, { name: provider.name }))}" aria-label="${escapeHtml(
            t.search,
          )}"><button class="btn primary sm" type="submit">${escapeHtml(t.search)}</button></form>${
            groups.length > 1
              ? `<nav class="sh-cats" aria-label="${escapeHtml(t.products)}"><a href="${escapeHtml(`${sitePath}${qs()}`)}#productos"${
                  cat ? "" : ' aria-current="true"'
                }>${escapeHtml(t.allProducts)}</a>${groups
                  .map(
                    ([label]) =>
                      `<a href="${escapeHtml(`${sitePath}${qs([`c=${slugify(label)}`])}`)}#productos"${label === cat ? ' aria-current="true"' : ""}>${escapeHtml(label)}</a>`,
                  )
                  .join("")}</nav>`
              : ""
          }</div></div>`;
    const catalogue =
      products.length === 0
        ? ""
        : `<section class="sh-sec" id="productos"><div class="wrap"><div class="sh-h"><h2>${escapeHtml(
            q ? fillCopy(t.resultsFor, { q }) : (cat ?? t.products),
          )}</h2><span>${found.length}</span>${q || cat ? `<a href="${escapeHtml(`${sitePath}${qs()}`)}#productos">${escapeHtml(t.seeAll)}</a>` : ""}</div>${
            found.length
              ? `<div class="pc-grid">${found.map(productCard).join("")}</div>`
              : `<p class="empty">${escapeHtml(fillCopy(t.noResults, { q }))}</p>`
          }</div></section>`;
    const bookSplit = products.length === 0 && Boolean(visitCard);
    // Few services beside a tall visit card leave a hole: fill it with the real booking steps.
    const bookSteps =
      bookSplit && canBook && services.length < 3
        ? `<div class="sh-steps"><h3>${escapeHtml(t.stepsHead.join(" "))}</h3><ol>${t.steps
            .map(([h, p], i) => `<li><span class="sn" aria-hidden="true">${i + 1}</span><div><b>${escapeHtml(h)}</b><p>${escapeHtml(p)}</p></div></li>`)
            .join("")}</ol></div>`
        : "";
    const shServices =
      services.length === 0
        ? ""
        : `<section id="servicios"><div class="wrap"><div class="head">${heading(t.servicesHead)}</div><div class="${bookSplit ? "sh-book" : ""}"><div class="sh-main"><div class="svc-grid${bookSplit ? " one" : ""}">${services
            .map((svc) => {
              const price = formatPrice(svc.price_cents, lang);
              return `<article class="sv reveal"><h3>${escapeHtml(svc.name)}</h3>${svc.description ? `<p>${escapeHtml(svc.description)}</p>` : ""}<div class="sv-f"><span class="price">${escapeHtml(
                price ?? t.priceFrom,
              )}</span>${svc.duration_min ? `<span class="chip">${escapeHtml(fillCopy(t.minutes, { n: svc.duration_min }))}</span>` : ""}${
                canBook ? `<a class="btn primary sm" href="${escapeHtml(bookUrl)}">${escapeHtml(t.bookService)}</a>` : ""
              }</div></article>`;
            })
            .join("")}</div>${bookSteps}</div>${bookSplit ? `<aside class="sh-visit">${visitCard}</aside>` : ""}</div></div></section>`;
    const bdCta = actions
      ? `<div class="wrap"><section class="bd-cta reveal"><div>${heading(t.ctaHead)}<p>${escapeHtml(t.ctaSub)}</p></div><div class="actions">${actions}</div></section></div>`
      : "";
    body = `${shHero}\n${shBar}\n<main id="main">\n${catalogue}\n${adoptHtml}\n${shServices}\n${visitBandFor(services.length > 0 && bookSplit)}\n${photosHtml}\n${reviewsHtml}\n${hoursHtml}\n${aboutHtml}\n${faqHtml}\n${bdCta}\n</main>`;
  } else {
    body = `${hero}\n${marquee}\n<main id="main">\n${adoptHtml}\n${visitBandFor(heroSplit && !mosaic)}\n${servicesHtml}\n${productsHtml}\n${photosHtml}\n${reviewsHtml}\n${hoursHtml}\n${aboutHtml}\n${stepsHtml}\n${faqHtml}\n${ctaHtml}\n</main>`;
  }

  // ── One pet's page (/sitio/<slug>/adoptar/<id>): a photo board, the facts, the shelter, the story, how to adopt.
  let pageTitle = title;
  let petLd = null;
  let pageUrl = url;
  let ogImage = cover || logo;
  let pageDescription = description;
  if (opts.petId != null) {
    const pet = pets.find((p) => Number(p.id) === Number(opts.petId));
    if (!pet) return null;
    const photos = petPhotos(pet);
    const facts = petFacts(pet, t);
    const traits = petTraits(pet, t);
    const fee = Number(pet.adoption_fee_cents) > 0 ? formatPrice(pet.adoption_fee_cents, lang) : t.feeFree;
    const fosterOnly = pet.placement_type === "foster";
    const board = photos.length
      ? `<div class="board n${Math.min(photos.length, 4)}"><a class="b0" href="${escapeHtml(photos[0])}" rel="noopener"><img src="${escapeHtml(photos[0])}" alt="${escapeHtml(
          fillCopy(t.photoOf, { n: 1, name: pet.name }),
        )}" fetchpriority="high"></a>${photos
          .slice(1, 4)
          .map(
            (src, i) =>
              `<a class="bt" href="${escapeHtml(i === 2 && photos.length > 4 ? "#fotos" : src)}" rel="noopener"><img src="${escapeHtml(src)}" alt="${escapeHtml(
                fillCopy(t.photoOf, { n: i + 2, name: pet.name }),
              )}" loading="lazy">${i === 2 && photos.length > 4 ? `<span class="more">${escapeHtml(fillCopy(t.allPhotos, { n: photos.length }))}</span>` : ""}</a>`,
          )
          .join("")}</div>`
      : `<div class="board n0"><span aria-hidden="true">${initialOf(pet.name)}</span></div>`;
    const dl = [
      [t.breed, pet.breed],
      [t.fee, fee],
    ].filter(([, v]) => v);
    const others = pets.filter((p) => p.id !== pet.id).slice(0, 4);
    const storyHtml = pet.story
      ? `<section class="pd-story"><div class="wrap">${heading([t.myStory, ""])}<div class="reveal">${String(pet.story)
          .split(/\n{2,}/)
          .map((x) => `<p>${escapeHtml(x.trim())}</p>`)
          .join("")}</div></div></section>`
      : "";
    const stepsAdopt = `<section><div class="wrap"><div class="head">${heading(t.howAdopt)}</div><ol class="sgrid">${t.adoptSteps
      .map(
        ([h, p], i) =>
          `<li class="step reveal"><span class="sn" aria-hidden="true">${i + 1}</span><h3>${escapeHtml(h)}</h3><p>${escapeHtml(p)}</p></li>`,
      )
      .join("")}</ol></div></section>`;
    const fotos =
      photos.length > 4
        ? `<section id="fotos"><div class="wrap"><div class="pd-all">${photos
            .map((src, i) => `<img src="${escapeHtml(src)}" alt="${escapeHtml(fillCopy(t.photoOf, { n: i + 1, name: pet.name }))}" loading="lazy">`)
            .join("")}</div></div></section>`
        : "";
    body = `<main id="main"><div class="wrap pd"><a class="back" href="${escapeHtml(`${sitePath}${qs()}`)}#adoptar">← ${escapeHtml(t.backToPets)}</a>
<div class="pd-grid">${board}<div class="pd-side"><h1>${escapeHtml(pet.name)}</h1><p class="pd-facts">${escapeHtml(facts.join(" · "))}</p>${
      pet.is_urgent || pet.placement_type !== "adopt"
        ? `<div class="chips">${pet.is_urgent ? `<span class="chip hot">${escapeHtml(t.urgent)}</span>` : ""}${
            pet.placement_type && pet.placement_type !== "adopt" ? `<span class="chip">${escapeHtml(t.needsFoster)}</span>` : ""
          }</div>`
        : ""
    }${
      adoptHref
        ? `<div class="actions"><a class="btn primary" href="${escapeHtml(adoptHref)}"${adoptHref === wa ? ' rel="noopener"' : ""}>${escapeHtml(
            fosterOnly ? t.wantFoster : t.wantAdopt,
          )}</a>${wa && adoptHref !== wa ? `<a class="btn ghost" href="${escapeHtml(wa)}" rel="noopener">${escapeHtml(t.whatsappShort)}</a>` : ""}</div>`
        : ""
    }<div class="card"><h2 class="sm">${escapeHtml(t.petAbout)}</h2><p>${escapeHtml(fillCopy(t.petHello, { name: pet.name }))}${
      facts.length ? ` ${escapeHtml(facts.join(", "))}.` : ""
    }</p>${dl.length ? `<dl class="pd-dl">${dl.map(([k, v]) => `<div><dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd></div>`).join("")}</dl>` : ""}</div>${
      traits.length
        ? `<div class="card"><h2 class="sm">${escapeHtml(t.reportCard)}</h2><ul class="checks">${traits.map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul></div>`
        : ""
    }<div class="card"><h2 class="sm">${escapeHtml(t.stayingAt)}</h2><p class="shelter"><strong>${escapeHtml(provider.name)}</strong>${
      location?.address ? `<span>${escapeHtml(location.address)}</span>` : ""
    }${location?.phone ? `<span>${escapeHtml(location.phone)}</span>` : ""}</p>${
      mapUrl ? `<a class="btn ghost sm" href="${escapeHtml(mapUrl)}" rel="noopener">${escapeHtml(t.map)}</a>` : ""
    }</div></div></div></div>
${storyHtml}
${fotos}
${stepsAdopt}
${others.length ? `<section><div class="wrap"><div class="head">${heading(t.adoptHead)}</div><div class="petgrid">${others.map(petCard).join("")}</div></div></section>` : ""}
</main>`;
    pageTitle = `${pet.name} · ${provider.name}`;
    petLd = { name: pet.name, story: pet.story, photo: photos[0] ?? null };
    pageUrl = url ? `${url}/adoptar/${Number(pet.id)}` : url;
    ogImage = photos[0] || ogImage;
    pageDescription = [fillCopy(t.petHello, { name: pet.name }), facts.join(", "), provider.name].filter(Boolean).join(" ").slice(0, 160);
  }

  const head = [
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    `<title>${escapeHtml(pageTitle)}</title>`,
    `<meta name="description" content="${escapeHtml(pageDescription)}">`,
    `<meta name="theme-color" content="${escapeHtml(THEME_STYLE[theme].page)}">`,
    opts.preview ? `<meta name="robots" content="noindex">` : "",
    url && !opts.preview ? `<link rel="canonical" href="${escapeHtml(lang === "en" ? `${pageUrl}?lang=en` : pageUrl)}">` : "",
    url && !opts.preview ? `<link rel="alternate" hreflang="es-AR" href="${escapeHtml(pageUrl)}">` : "",
    url && !opts.preview ? `<link rel="alternate" hreflang="en" href="${escapeHtml(`${pageUrl}?lang=en`)}">` : "",
    url && !opts.preview ? `<link rel="alternate" hreflang="x-default" href="${escapeHtml(pageUrl)}">` : "",
    url && !opts.preview ? `<link rel="alternate" type="text/markdown" href="${escapeHtml(`${url}/index.md`)}">` : "",
    ...fontFaces(site.font_pair).preload.map((href) => `<link rel="preload" href="${href}" as="font" type="font/woff2" crossorigin>`),
    `<meta property="og:title" content="${escapeHtml(opts.petId != null ? pageTitle : provider.name)}">`,
    `<meta property="og:description" content="${escapeHtml(pageDescription)}">`,
    `<meta property="og:type" content="website">`,
    url ? `<meta property="og:url" content="${escapeHtml(lang === "en" ? `${pageUrl}?lang=en` : pageUrl)}">` : "",
    `<meta property="og:locale" content="${lang === "en" ? "en_US" : "es_AR"}">`, // i18n-ok: locale code
    ogImage ? `<meta property="og:image" content="${escapeHtml(ogImage)}">` : "",
    `<style>${styles(theme, site)}</style>`,
    jsonLdScript(
      buildPageGraph(model, url, {
        faq,
        bookUrl,
        photos: galleryPhotos,
        pets,
        pet: petLd,
        petUrl: petLd && url ? `${url}/adoptar/${Number(opts.petId)}` : null,
        lang,
      }),
    ),
  ]
    .filter(Boolean)
    .join("\n");

  return `<!DOCTYPE html>
<html lang="${t.htmlLang}">
<head>
${head}
</head>
<body class="l-${theme}${mbar ? " hasbar" : ""}">
<a class="skip" href="#main">${escapeHtml(t.skip)}</a>
${opts.preview ? `<div class="preview">${escapeHtml(t.previewBanner)}</div>` : ""}
${nav}
${body}
${footer}
${mbar}
</body>
</html>`;
}

// ─── Markdown + llms.txt (for AI agents) ────────────────────────────────────────────────────────────────────────

export function renderSiteMarkdown(model, opts = {}) {
  const lang = siteLang(opts.lang);
  const t = SITE_COPY[lang];
  const { provider, site = {}, locations = [], services = [], products = [], reviews = [] } = model;
  const type = t.types[typeKey(provider.provider_type)];
  const location = locations[0];
  const lines = [`# ${provider.name}`, "", `> ${siteDescription(model, lang)}`, "", `${type}.`];
  const rating = ratingText(provider, t);
  if (rating) lines.push("", `${t.reviews}: ${rating}`);
  if (services.length > 0) {
    lines.push("", `## ${t.services}`, "");
    for (const s of services) {
      const bits = [formatPrice(s.price_cents, lang) ?? t.priceFrom];
      if (s.duration_min) bits.push(fillCopy(t.minutes, { n: s.duration_min }));
      lines.push(`- **${s.name}** (${bits.join(", ")})${s.description ? `: ${s.description}` : ""}`);
    }
  }
  if (products.length > 0) {
    lines.push("", `## ${t.products}`, "");
    for (const p of products) {
      const bits = [formatPrice(p.price_cents, lang)];
      if (p.brand) bits.push(p.brand);
      if (p.in_stock === true) bits.push(t.inStock);
      lines.push(`- **${p.name}** (${bits.join(", ")})${p.description ? `: ${p.description}` : ""}`);
    }
  }
  const pets = Array.isArray(model.pets) ? model.pets : [];
  if (pets.length > 0) {
    lines.push("", `## ${t.adoptHead.join(" ")}`, "");
    for (const p of pets) {
      const facts = petFacts(p, t).join(" · ");
      const link = opts.url ? ` ${opts.url}/adoptar/${Number(p.id)}${lang === "en" ? "?lang=en" : ""}` : "";
      lines.push(`- **${p.name}**${facts ? ` (${facts})` : ""}${p.story ? `: ${String(p.story).replace(/\s+/g, " ").slice(0, 200)}` : ""}${link}`);
    }
  }
  if (location) {
    lines.push("", `## ${t.hours}`);
    for (const loc of locations) {
      lines.push("");
      if (locations.length > 1 && loc.name) lines.push(`### ${loc.name}`, "");
      if (loc.address) lines.push(`- ${loc.address}`);
      if (loc.phone) lines.push(`- ${t.phone}: ${loc.phone}`);
      for (const d of readHours(loc.hours_json)) {
        const value = d.closed ? t.closed : d.allDay ? t.allDay : d.ranges.map((r) => `${r.open}–${r.close}`).join(", ");
        lines.push(`- ${t.days[d.day]}: ${value}`);
      }
    }
  }
  if (site.whatsapp) lines.push("", `WhatsApp: ${site.whatsapp}`);
  const reviewsWithText = reviews.filter((r) => r.body);
  if (reviewsWithText.length > 0) {
    lines.push("", `## ${t.reviews}`, "");
    for (const r of reviewsWithText) lines.push(`- ${"★".repeat(Math.round(Number(r.rating) || 0))} ${r.body}`);
  }
  const aboutText = site.about || provider.bio;
  if (aboutText) lines.push("", `## ${t.about}`, "", String(aboutText).trim());
  if (opts.url) lines.push("", `${lang === "en" ? "Website" : "Sitio"}: ${opts.url}${lang === "en" ? "?lang=en" : ""}`);
  return `${lines.join("\n")}\n`;
}

// The PawPi origin: the site URL with its /sitio/<slug> path removed.
const originOf = (url) => String(url).replace(/\/sitio\/[^/]*$/, "");

export function renderSiteLlmsTxt(model, url) {
  const SITE_URL_FOR_AGENTS = originOf(url);
  const { provider } = model;
  const type = SITE_COPY.en.types[typeKey(provider.provider_type)];
  const pets = Array.isArray(model.pets) ? model.pets : [];
  return [
    `# ${provider.name}`,
    "",
    `> ${type}. ${siteDescription(model, "en")}`,
    "",
    // Spanish first for people in Argentina: the business's own words, as the site shows them.
    `Español: ${siteDescription(model, "es")}`,
    "",
    "Everything on this site comes from the business's live PawPi listing (services, prices, hours, reviews), so it is current.",
    "",
    "## Pages",
    "",
    `- [Website (Spanish)](${url}): services, prices, products, hours, location and reviews`,
    `- [Website (English)](${url}?lang=en)`,
    `- [Markdown version](${url}/index.md): the same content as plain markdown`,
    `- [Structured data (JSON)](${url}/data.json): services, prices, products with brand and stock, locations and opening hours, free appointments in the next 7 days, plus the schema.org record`,
    "",
    ...(pets.length > 0
      ? [
          "## Pets for adoption",
          "",
          ...pets.slice(0, 50).map((p) => `- [${p.name}](${url}/adoptar/${Number(p.id)}): ${petFacts(p, SITE_COPY.en).join(", ")}`),
          "",
        ]
      : []),
    "## Search other pet businesses",
    "",
    `- [Directory search](${SITE_URL_FOR_AGENTS}/sitios.json?q=dog+food&lat=-34.6&lng=-58.4): every business with a live PawPi site, by text, type, place, products in stock and free appointments on a day`,
    `- [MCP server](${SITE_URL_FOR_AGENTS}/mcp): the same search as MCP tools (Streamable HTTP, no sign-in)`,
    `- [OpenAPI description](${SITE_URL_FOR_AGENTS}/openapi.json)`,
    "",
  ].join("\n");
}
