// PawPi Sites directory pages: /sitios (every live business site) and /sitios/<tipo> (one kind of business), grouped by
// the place in each address ("Palermo, CABA" → "CABA"). Server-rendered HTML in Spanish (es-AR, ?lang=en for English),
// no client JavaScript, one schema.org CollectionPage + ItemList. They give search engines and AI assistants one
// crawlable page per kind of business that links every site, with what each one can do right now (products in stock,
// free appointments, pets for adoption), all from live data.
// listHubSites() runs the query; renderHubHtml() / renderHubMarkdown() are pure (tested).
import sql from "@/app/api/utils/sql";
import { SITE_SLUG_RE } from "./load.js";

const UNDEFINED_TABLE = "42P01";
const MAX_SITES = 1000;

// URL segment (Spanish, what people search) → provider_type. Never rename a segment: it is a public URL.
export const HUB_TYPES = {
  veterinarias: "vet",
  "pet-shops": "shop",
  refugios: "shelter",
  paseadores: "walker",
  guarderias: "daycare",
  peluquerias: "groomer",
};

const COPY = {
  es: {
    htmlLang: "es-AR",
    allTitle: "Negocios para mascotas en Argentina",
    allLede: "Veterinarias, pet shops, refugios, paseadores, guarderías y peluquerías con su sitio en PawPi: precios, stock, turnos libres y mascotas en adopción, siempre al día.",
    types: {
      vet: ["Veterinarias", "Veterinarias con turnos, precios y horarios al día."],
      shop: ["Pet shops", "Pet shops con productos, precios y stock al día."],
      shelter: ["Refugios y rescatistas", "Perros y gatos que buscan una familia o un tránsito."],
      walker: ["Paseadores de perros", "Paseadores con precios y horarios disponibles."],
      daycare: ["Guarderías caninas", "Guarderías con lugares y precios al día."],
      groomer: ["Peluquerías caninas", "Peluquerías con turnos libres y precios."],
    },
    in: "en",
    all: "Todos",
    count: (n) => (n === 1 ? "1 negocio" : `${n} negocios`),
    stock: (n) => (n === 1 ? "1 producto en stock" : `${n} productos en stock`),
    pets: (n) => (n === 1 ? "1 mascota en adopción" : `${n} mascotas en adopción`),
    services: (n) => (n === 1 ? "1 servicio con precio" : `${n} servicios con precio`),
    booking: "Turnos online",
    reviews: (avg, n) => `${avg} ★ (${n})`,
    empty: "Todavía no hay negocios publicados en esta categoría.",
    other: "Otros lugares",
    forAgents: "Para asistentes de IA: estos mismos datos están en",
    footer: "Datos de los negocios en PawPi, actualizados en vivo.",
    otherLang: "English",
  },
  en: {
    htmlLang: "en",
    allTitle: "Pet businesses in Argentina",
    allLede: "Vets, pet shops, shelters, dog walkers, daycare and groomers with a PawPi site: prices, stock, free appointments and pets for adoption, always current.",
    types: {
      vet: ["Vet clinics", "Vets with appointments, prices and opening hours, always current."],
      shop: ["Pet shops", "Pet shops with products, prices and stock, always current."],
      shelter: ["Shelters and rescuers", "Dogs and cats looking for a home or a foster."],
      walker: ["Dog walkers", "Dog walkers with prices and free times."],
      daycare: ["Dog daycare", "Daycare with places and prices, always current."],
      groomer: ["Dog groomers", "Groomers with free appointments and prices."],
    },
    in: "in",
    all: "All",
    count: (n) => (n === 1 ? "1 business" : `${n} businesses`),
    stock: (n) => (n === 1 ? "1 product in stock" : `${n} products in stock`),
    pets: (n) => (n === 1 ? "1 pet for adoption" : `${n} pets for adoption`),
    services: (n) => (n === 1 ? "1 priced service" : `${n} priced services`),
    booking: "Online booking",
    reviews: (avg, n) => `${avg} ★ (${n})`,
    empty: "No business of this kind is published yet.",
    other: "Other places",
    forAgents: "For AI assistants: the same data is in",
    footer: "Business data from PawPi, updated live.",
    otherLang: "Español",
  },
};

const esc = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

/** "Av. Cabildo 2000, Belgrano, CABA" → "CABA": the last part of the address, the city or area people search for. */
export function areaOf(address) {
  const parts = String(address ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p && !/^\d/.test(p) && !/^(argentina|ar)$/i.test(p) && !/^[a-z]?\d{4}[a-z]{0,3}$/i.test(p));
  if (parts.length < 2) return null;
  return parts[parts.length - 1].slice(0, 60);
}

export async function listHubSites() {
  try {
    const rows = await sql`
      SELECT p.slug, p.name, p.provider_type, s.tagline,
        (SELECT l.address FROM provider_locations l WHERE l.provider_id = p.id ORDER BY l.created_at ASC LIMIT 1) AS address,
        (SELECT ROUND(AVG(r.rating)::numeric, 1) FROM provider_reviews r WHERE r.provider_id = p.id AND r.hidden_at IS NULL) AS avg_rating,
        (SELECT COUNT(*)::int FROM provider_reviews r WHERE r.provider_id = p.id AND r.hidden_at IS NULL) AS review_count,
        (SELECT COUNT(*)::int FROM provider_services ps WHERE ps.provider_id = p.id AND ps.active = true AND ps.price_cents IS NOT NULL) AS priced_services,
        (SELECT COUNT(*)::int FROM shop_products sp WHERE sp.provider_id = p.id AND sp.active = true AND sp.is_rx = false AND sp.stock_qty > 0) AS in_stock,
        (SELECT COUNT(*)::int FROM adoptable_listings a WHERE a.provider_id = p.id AND a.status = 'available' AND a.hidden_at IS NULL) AS pets,
        EXISTS (SELECT 1 FROM provider_availability av WHERE av.provider_id = p.id AND av.active = true) AS takes_bookings
      FROM providers p
      JOIN provider_sites s ON s.provider_id = p.id
      WHERE p.status = 'published' AND s.status = 'live' AND s.published_at IS NOT NULL
      ORDER BY p.name ASC
      LIMIT ${MAX_SITES}
    `;
    return rows.filter((r) => typeof r.slug === "string" && SITE_SLUG_RE.test(r.slug));
  } catch (e) {
    if (e?.code === UNDEFINED_TABLE) return [];
    throw e;
  }
}

/** The sites of one hub, grouped by area (largest group first, "other places" last). */
export function groupByArea(sites) {
  const groups = new Map();
  for (const site of sites) {
    const area = areaOf(site.address);
    if (!groups.has(area)) groups.set(area, []);
    groups.get(area).push(site);
  }
  return [...groups.entries()].sort(([a, x], [b, y]) => (a === null) - (b === null) || y.length - x.length || String(a).localeCompare(String(b)));
}

function facts(site, t) {
  const out = [];
  if (Number(site.review_count) > 0 && site.avg_rating != null) out.push(t.reviews(site.avg_rating, site.review_count));
  if (Number(site.pets) > 0) out.push(t.pets(Number(site.pets)));
  if (Number(site.in_stock) > 0) out.push(t.stock(Number(site.in_stock)));
  if (Number(site.priced_services) > 0) out.push(t.services(Number(site.priced_services)));
  if (site.takes_bookings) out.push(t.booking);
  return out;
}

const typeOfSegment = (segment) => (segment ? HUB_TYPES[segment] ?? null : null);

/** The sites a hub shows: all, or one kind. */
export function hubSites(sites, segment) {
  const type = typeOfSegment(segment);
  return type ? sites.filter((s) => s.provider_type === type) : sites;
}

function hubText(segment, t) {
  const type = typeOfSegment(segment);
  return type ? { title: `${t.types[type][0]} ${t.in} Argentina`, lede: t.types[type][1] } : { title: t.allTitle, lede: t.allLede };
}

export function renderHubHtml(sites, { segment = null, lang = "es", origin }) {
  const t = COPY[lang === "en" ? "en" : "es"];
  const shown = hubSites(sites, segment);
  const { title, lede } = hubText(segment, t);
  const path = segment ? `/sitios/${segment}` : "/sitios";
  const url = `${origin}${path}`;
  const q = lang === "en" ? "?lang=en" : "";
  const nav = [["", t.all], ...Object.entries(HUB_TYPES).map(([seg, type]) => [seg, t.types[type][0]])]
    .map(([seg, label]) => {
      const href = `${seg ? `/sitios/${seg}` : "/sitios"}${q}`;
      return `<a href="${esc(href)}"${(seg || null) === segment ? ' aria-current="page"' : ""}>${esc(label)}</a>`;
    })
    .join("");
  const card = (s) => {
    const f = facts(s, t);
    return `<li class="c"><a href="${esc(`/sitio/${s.slug}${q}`)}"><h3>${esc(s.name)}</h3><p class="k">${esc(t.types[s.provider_type]?.[0] ?? "")}${s.address ? ` · ${esc(s.address)}` : ""}</p>${s.tagline ? `<p>${esc(s.tagline)}</p>` : ""}${
      f.length ? `<ul class="f">${f.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""
    }</a></li>`;
  };
  const groups = groupByArea(shown);
  const body =
    shown.length === 0
      ? `<p class="empty">${esc(t.empty)}</p>`
      : groups
          .map(
            ([area, list]) =>
              `<section><h2>${esc(area ? `${hubText(segment, t).title.replace(/ (en|in) Argentina$/, "")} ${t.in} ${area}` : t.other)}</h2><ul class="g">${list
                .map(card)
                .join("")}</ul></section>`,
          )
          .join("\n");
  const ld = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    "@id": url,
    url,
    name: title,
    description: lede,
    inLanguage: t.htmlLang,
    isPartOf: { "@type": "WebSite", name: "PawPi", url: origin },
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: shown.length,
      itemListElement: shown.map((s, i) => ({ "@type": "ListItem", position: i + 1, url: `${origin}/sitio/${s.slug}`, name: s.name })),
    },
  };
  const json = JSON.stringify(ld).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
  const typeParam = typeOfSegment(segment) ? `&type=${typeOfSegment(segment)}` : "";
  return `<!DOCTYPE html>
<html lang="${t.htmlLang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · PawPi</title>
<meta name="description" content="${esc(lede)}">
<link rel="canonical" href="${esc(lang === "en" ? `${url}?lang=en` : url)}">
<link rel="alternate" hreflang="es-AR" href="${esc(url)}">
<link rel="alternate" hreflang="en" href="${esc(`${url}?lang=en`)}">
<link rel="alternate" hreflang="x-default" href="${esc(url)}">
<link rel="alternate" type="text/markdown" href="${esc(`${url}.md`)}">
<link rel="preload" href="/fonts/nunito-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(lede)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${esc(url)}">
<meta property="og:locale" content="${lang === "en" ? "en_US" : "es_AR"}">
<style>
@font-face{font-family:"Nunito";font-weight:200 1000;font-display:swap;src:url(/fonts/nunito-latin-wght-normal.woff2) format("woff2")}
*{box-sizing:border-box}
body{margin:0;background:#FFF7EF;color:#3B241B;font-family:Nunito,system-ui,sans-serif;line-height:1.55}
.w{max-width:1100px;margin:0 auto;padding:0 20px}
header{padding:28px 0 8px}
.top{display:flex;justify-content:space-between;align-items:center;font-weight:700}
.top .wm{font-weight:800;letter-spacing:-0.02em;font-size:22px}
.top a{text-decoration:none;color:inherit}
h1,h2,h3{font-weight:800;letter-spacing:-0.02em;margin:0}
h1{font-size:clamp(34px,5vw,56px);line-height:1.05;margin-top:24px}
.lede{color:#7A6254;font-size:18px;max-width:60ch;margin:10px 0 0}
nav.t{display:flex;gap:8px;overflow-x:auto;padding:18px 0;scrollbar-width:none}
nav.t a{flex:none;padding:8px 16px;border-radius:999px;background:#F8EBDD;text-decoration:none;color:#3B241B;font-weight:700;white-space:nowrap}
nav.t a[aria-current]{background:#3B241B;color:#FFF7EF}
section{padding:18px 0}
h2{font-size:28px;margin-bottom:12px}
ul.g{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px}
.c a{display:block;height:100%;background:#FFFCF8;border:1px solid #F0E0D0;border-radius:20px;padding:18px;text-decoration:none;color:inherit}
.c a:hover{border-color:#3B241B}
.c h3{font-size:22px}
.c p{margin:4px 0 0;color:#7A6254;font-size:15px}
.c .k{font-weight:700}
ul.f{list-style:none;margin:10px 0 0;padding:0;display:flex;flex-wrap:wrap;gap:6px}
ul.f li{background:#F8EBDD;border-radius:999px;padding:3px 10px;font-size:13px;font-weight:700;white-space:nowrap}
.empty{color:#7A6254}
footer{padding:28px 0 40px;color:#7A6254;font-size:14px}
footer a{color:#3B241B}
</style>
<script type="application/ld+json">${json}</script>
</head>
<body>
<header><div class="w"><div class="top"><a class="wm" href="/${q}">PawPi</a><a href="${esc(`${path}${lang === "en" ? "" : "?lang=en"}`)}">${esc(t.otherLang)}</a></div>
<h1>${esc(title)}</h1><p class="lede">${esc(lede)}</p><p class="lede">${esc(t.count(shown.length))}</p>
<nav class="t" aria-label="${esc(t.all)}">${nav}</nav></div></header>
<main class="w">
${body}
</main>
<footer class="w"><p>${esc(t.footer)}</p><p>${esc(t.forAgents)} <a href="${esc(`/sitios.json?limit=20${typeParam}`)}">sitios.json</a>, <a href="/mcp">MCP</a> · <a href="${esc(`${path}.md`)}">Markdown</a></p></footer>
</body>
</html>`;
}

/** The same page as Markdown, for agents and LLM crawlers. */
export function renderHubMarkdown(sites, { segment = null, lang = "es", origin }) {
  const t = COPY[lang === "en" ? "en" : "es"];
  const shown = hubSites(sites, segment);
  const { title, lede } = hubText(segment, t);
  const lines = [`# ${title}`, "", `> ${lede}`, "", t.count(shown.length), ""];
  for (const [area, list] of groupByArea(shown)) {
    lines.push(`## ${area ?? t.other}`, "");
    for (const s of list) {
      const f = facts(s, t);
      lines.push(`- [${s.name}](${origin}/sitio/${s.slug})${s.address ? `, ${s.address}` : ""}${f.length ? `: ${f.join(", ")}` : ""} (data: ${origin}/sitio/${s.slug}/data.json)`);
    }
    lines.push("");
  }
  lines.push(`${t.forAgents} ${origin}/sitios.json and ${origin}/mcp`, "");
  return lines.join("\n");
}
