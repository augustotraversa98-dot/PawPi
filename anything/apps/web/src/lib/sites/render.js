// PawPi Sites renderer: turns a business's PawPi data into a complete, server-rendered website.
//
// Everything a person or an AI agent needs is in the raw HTML (no client JavaScript at all): name, services with
// prices, products, opening hours, address, reviews, plus schema.org JSON-LD. The same model also renders a
// markdown version and an llms.txt for agents. Pure functions over a plain model, so the tests pin the output.
// Leaf module: relative imports only.
//
// Brand: the frame uses only the PawPi palette and Nunito (pawpi-brand-kit/BRAND-GUIDELINES.md); the content is the
// business's own name, logo, photos and (0193) its own brand colour, which replaces the theme's accent on the hero and
// the main buttons. Text on that colour is PawPi cream or brown (./brand.js picks the one that reads). The footer's
// "made with PawPi" stays PawPi brown. No paw mark is drawn here.

import { SITE_COPY, fillCopy, siteLang } from "./copy.js";
import { normalizeHex, textOn, tint } from "./brand.js";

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

// JSON inside <script> must not be able to close the tag.
export function jsonLdScript(data) {
  const json = JSON.stringify(data).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
  return `<script type="application/ld+json">${json}</script>`;
}

// ─── HTML ───────────────────────────────────────────────────────────────────────────────────────────────────────

function styles(theme, brandColor) {
  const base = THEME_STYLE[theme] ?? THEME_STYLE.calido;
  const brand = normalizeHex(brandColor);
  // The business's own colour: main buttons and stars in it, the hero band a soft tint of it.
  const s = brand ? { ...base, accent: brand, accentText: textOn(brand), hero: tint(brand), stars: brand } : base;
  return `
@font-face{font-family:"Nunito";font-style:normal;font-weight:200 1000;font-display:swap;src:url(/fonts/nunito-latin-wght-normal.woff2) format("woff2")}
*{box-sizing:border-box}
body{margin:0;background:${s.page};color:${C.brown};font-family:Nunito,system-ui,-apple-system,"Segoe UI",sans-serif;line-height:1.5}
a{color:inherit}
.wrap{max-width:960px;margin:0 auto;padding:0 20px}
.preview{background:${C.brown};color:${C.cream};text-align:center;padding:10px 16px;font-weight:700;font-size:14px}
header.hero{background:${s.hero};padding:0 0 32px}
.cover{width:100%;height:260px;object-fit:cover;display:block}
.id{display:flex;gap:16px;align-items:center;padding-top:24px}
.logo{width:72px;height:72px;border-radius:50%;object-fit:cover;border:3px solid ${C.card};background:${C.card}}
h1{font-weight:800;letter-spacing:-0.02em;font-size:34px;line-height:1.15;margin:0}
.type{color:${C.muted};font-weight:700;margin:4px 0 0}
.tagline{font-size:18px;margin:16px 0 0;max-width:640px}
.rating{margin:8px 0 0;font-weight:700}
.stars{color:${s.stars ?? C.coral}}
.actions{display:flex;flex-wrap:wrap;gap:12px;margin-top:20px}
.btn{display:inline-block;padding:12px 22px;border-radius:999px;font-weight:800;text-decoration:none;border:2px solid ${s.accent}}
.btn.primary{background:${s.accent};color:${s.accentText}}
.btn.ghost{background:transparent;color:${C.brown};border-color:${C.brown}}
.lang{float:right;margin-top:16px;font-weight:700;font-size:14px}
section{padding:32px 0 8px}
h2{font-weight:800;letter-spacing:-0.02em;font-size:24px;margin:0 0 16px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:16px}
.card{background:${C.card};border:1px solid ${C.border};border-radius:${s.radius}px;padding:18px}
.card h3{margin:0 0 6px;font-size:18px;font-weight:800}
.card p{margin:0 0 8px;color:${C.muted}}
.meta{display:flex;gap:12px;flex-wrap:wrap;font-weight:700}
.price{color:${C.brown}}
.chip{background:${C.sand};border-radius:8px;padding:2px 8px;font-size:14px}
.product img{width:100%;height:160px;object-fit:cover;border-radius:${Math.max(8, s.radius - 8)}px;margin-bottom:10px;background:${C.sand}}
table.hours{border-collapse:collapse;width:100%;max-width:420px}
table.hours td{padding:6px 0;border-bottom:1px solid ${C.border}}
table.hours td:last-child{text-align:right;font-weight:700}
blockquote,figure{margin:0}
.review .stars{display:block;margin-bottom:6px}
.empty{color:${C.muted}}
footer{padding:40px 0;color:${C.muted};font-size:14px;text-align:center}
footer a{font-weight:800;color:${C.brown}}
@media (max-width:600px){h1{font-size:28px}.cover{height:180px}}
`;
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

// model: { provider, site, locations, services, products, reviews }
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
  const rating = ratingText(provider, t);
  const otherLang = lang === "es" ? "en" : "es";
  const otherHref = otherLang === "en" ? "?lang=en" : "?lang=es";

  const actions = [
    bookUrl && services.length > 0 ? `<a class="btn primary" href="${escapeHtml(bookUrl)}">${escapeHtml(t.book)}</a>` : "",
    wa ? `<a class="btn ${bookUrl && services.length > 0 ? "ghost" : "primary"}" href="${escapeHtml(wa)}" rel="noopener">${escapeHtml(t.whatsapp)}</a>` : "",
    tel ? `<a class="btn ghost" href="${escapeHtml(tel)}">${escapeHtml(t.call)}</a>` : "",
  ].join("");

  const servicesHtml =
    services.length === 0
      ? ""
      : `<section id="servicios"><div class="wrap"><h2>${escapeHtml(t.services)}</h2><div class="grid">${services
          .map((s) => {
            const price = formatPrice(s.price_cents, lang);
            return `<article class="card"><h3>${escapeHtml(s.name)}</h3>${
              s.description ? `<p>${escapeHtml(s.description)}</p>` : ""
            }<div class="meta"><span class="price">${escapeHtml(price ?? t.priceFrom)}</span>${
              s.duration_min ? `<span class="chip">${escapeHtml(fillCopy(t.minutes, { n: s.duration_min }))}</span>` : ""
            }</div></article>`;
          })
          .join("")}</div></div></section>`;

  const productsHtml =
    products.length === 0
      ? ""
      : `<section id="productos"><div class="wrap"><h2>${escapeHtml(t.products)}</h2><div class="grid">${products
          .map((p) => {
            const img = safeUrl(p.image_url);
            return `<article class="card product">${
              img ? `<img src="${escapeHtml(img)}" alt="${escapeHtml(p.name)}" loading="lazy">` : ""
            }<h3>${escapeHtml(p.name)}</h3>${p.brand ? `<p class="type">${escapeHtml(p.brand)}</p>` : ""}${
              p.description ? `<p>${escapeHtml(p.description)}</p>` : ""
            }<div class="meta"><span class="price">${escapeHtml(formatPrice(p.price_cents, lang) ?? "")}</span>${
              p.in_stock === true ? `<span class="chip">${escapeHtml(t.inStock)}</span>` : ""
            }</div></article>`;
          })
          .join("")}</div></div></section>`;

  const reviewsWithText = reviews.filter((r) => r.body);
  const reviewsHtml = `<section id="resenas"><div class="wrap"><h2>${escapeHtml(t.reviews)}</h2>${
    reviewsWithText.length === 0
      ? `<p class="empty">${escapeHtml(t.noReviews)}</p>`
      : `<div class="grid">${reviewsWithText
          .map(
            (r) =>
              `<figure class="card review"><blockquote>${stars(r.rating)}<p>${escapeHtml(r.body)}</p></blockquote><figcaption>${escapeHtml(
                t.reviewer,
              )}</figcaption></figure>`,
          )
          .join("")}</div>`
  }</div></section>`;

  const locationHtml = (loc, i) => {
    const locTel = telLink(loc.phone);
    const mapUrl =
      (i === 0 ? safeUrl(provider.google_maps_url) : null) ||
      (loc.lat != null && loc.lng != null
        ? `https://www.google.com/maps/search/?api=1&query=${Number(loc.lat)},${Number(loc.lng)}`
        : null);
    return `${locations.length > 1 && loc.name ? `<h3>${escapeHtml(loc.name)}</h3>` : ""}<div class="grid"><div>${hoursTable(
      loc,
      t,
    )}</div><div class="card">${loc.address ? `<p><strong>${escapeHtml(loc.address)}</strong></p>` : ""}${
      loc.phone ? `<p>${escapeHtml(t.phone)}: <a href="${escapeHtml(locTel ?? "#")}">${escapeHtml(loc.phone)}</a></p>` : ""
    }${mapUrl ? `<p><a href="${escapeHtml(mapUrl)}" rel="noopener">${escapeHtml(t.map)}</a></p>` : ""}</div></div>`;
  };
  const hoursHtml = location
    ? `<section id="horarios"><div class="wrap"><h2>${escapeHtml(t.hours)}</h2>${locations.map(locationHtml).join("")}</div></section>`
    : "";

  const aboutText = site.about || provider.bio;
  const aboutHtml = aboutText
    ? `<section id="nosotros"><div class="wrap"><h2>${escapeHtml(t.about)}</h2><div class="card">${String(aboutText)
        .split(/\n{2,}/)
        .map((p) => `<p>${escapeHtml(p.trim())}</p>`)
        .join("")}</div></div></section>`
    : "";

  const head = [
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(description)}">`,
    opts.preview ? `<meta name="robots" content="noindex">` : "",
    url && !opts.preview ? `<link rel="canonical" href="${escapeHtml(lang === "en" ? `${url}?lang=en` : url)}">` : "",
    url && !opts.preview ? `<link rel="alternate" hreflang="es-AR" href="${escapeHtml(url)}">` : "",
    url && !opts.preview ? `<link rel="alternate" hreflang="en" href="${escapeHtml(`${url}?lang=en`)}">` : "",
    url && !opts.preview ? `<link rel="alternate" hreflang="x-default" href="${escapeHtml(url)}">` : "",
    url && !opts.preview ? `<link rel="alternate" type="text/markdown" href="${escapeHtml(`${url}/index.md`)}">` : "",
    `<meta property="og:title" content="${escapeHtml(provider.name)}">`,
    `<meta property="og:description" content="${escapeHtml(description)}">`,
    `<meta property="og:type" content="website">`,
    url ? `<meta property="og:url" content="${escapeHtml(lang === "en" ? `${url}?lang=en` : url)}">` : "",
    `<meta property="og:locale" content="${lang === "en" ? "en_US" : "es_AR"}">`, // i18n-ok: locale code
    cover || logo ? `<meta property="og:image" content="${escapeHtml(cover || logo)}">` : "",
    `<style>${styles(theme, site.brand_color)}</style>`,
    jsonLdScript(buildJsonLd(model, url)),
  ]
    .filter(Boolean)
    .join("\n");

  return `<!DOCTYPE html>
<html lang="${t.htmlLang}">
<head>
${head}
</head>
<body>
${opts.preview ? `<div class="preview">${escapeHtml(t.previewBanner)}</div>` : ""}
<header class="hero">
${cover ? `<img class="cover" src="${escapeHtml(cover)}" alt="">` : ""}
<div class="wrap">
${opts.preview ? "" : `<a class="lang" href="${otherHref}" hreflang="${otherLang}">${escapeHtml(t.language)}</a>`}
<div class="id">${logo ? `<img class="logo" src="${escapeHtml(logo)}" alt="${escapeHtml(provider.name)}">` : ""}<div><h1>${escapeHtml(
    provider.name,
  )}</h1><p class="type">${escapeHtml(type)}</p></div></div>
${site.tagline ? `<p class="tagline">${escapeHtml(site.tagline)}</p>` : ""}
${rating ? `<p class="rating">${stars(provider.avg_rating)} ${escapeHtml(rating)}</p>` : ""}
${actions ? `<div class="actions">${actions}</div>` : ""}
</div>
</header>
<main>
${servicesHtml}
${productsHtml}
${reviewsHtml}
${hoursHtml}
${aboutHtml}
</main>
<footer><div class="wrap"><a href="https://www.pawpi.info" rel="noopener">${escapeHtml(t.madeWith)}</a></div></footer>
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
  return [
    `# ${provider.name}`,
    "",
    `> ${type}. ${siteDescription(model, "en")}`,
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
    "## Search other pet businesses",
    "",
    `- [Directory search](${SITE_URL_FOR_AGENTS}/sitios.json?q=dog+food&lat=-34.6&lng=-58.4): every business with a live PawPi site, by text, type, place, products in stock and free appointments on a day`,
    `- [MCP server](${SITE_URL_FOR_AGENTS}/mcp): the same search as MCP tools (Streamable HTTP, no sign-in)`,
    `- [OpenAPI description](${SITE_URL_FOR_AGENTS}/openapi.json)`,
    "",
  ].join("\n");
}
