// PawPi Sites for AI agents: one business as plain, stable JSON (GET /sitio/<slug>/data.json, the MCP tool
// get_pet_business, and each result of the directory search). Pure functions over the site model from load.js, so the
// tests pin the shape. The shape is described in lib/agent/openapi.js; change both together.
// Leaf module: relative imports only.
//
// Only what the business already shows on its public site: no staff, no customers, no review authors, no stock
// counts (just "in stock" when PawPi knows it is).

import { SITE_COPY } from "./copy.js";
import { buildJsonLd, readHours, safeUrl, siteDescription } from "./render.js";

const typeKey = (type) => (SITE_COPY.en.types[type] ? type : "other");

const money = (cents) => (cents == null || !Number.isFinite(Number(cents)) ? null : Number(cents) / 100);

export function agentHours(hoursJson) {
  return readHours(hoursJson).map((d) =>
    d.closed ? { day: d.day, closed: true } : { day: d.day, ranges: d.ranges.map((r) => ({ opens: r.open, closes: r.close })) },
  );
}

export function agentLocation(location) {
  return {
    name: location.name ?? null,
    address: location.address ?? null,
    lat: location.lat == null ? null : Number(location.lat),
    lng: location.lng == null ? null : Number(location.lng),
    phone: location.phone ?? null,
    opening_hours: agentHours(location.hours_json),
  };
}

export function agentProduct(p) {
  return {
    name: p.name,
    description: p.description ?? null,
    brand: p.brand ?? null,
    category: p.category ?? null,
    price: money(p.price_cents),
    currency: p.currency || "ARS",
    // true only when PawPi knows it is in stock; null means "ask the business".
    in_stock: p.in_stock === true ? true : null,
    image: safeUrl(p.image_url),
  };
}

export function agentService(s) {
  return {
    name: s.name,
    description: s.description ?? null,
    duration_min: s.duration_min ?? null,
    price: money(s.price_cents),
    currency: "ARS",
  };
}

// Free slots → what an agent quotes: the slot in UTC plus the business's own local day and time.
export function agentSlots(open, max) {
  if (!open) return null;
  const fmt = (iso) => {
    try {
      const parts = Object.fromEntries(
        new Intl.DateTimeFormat("en-CA", {
          timeZone: open.time_zone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
          weekday: "short",
        })
          .formatToParts(new Date(iso))
          .map((p) => [p.type, p.value]),
      );
      return { local_date: `${parts.year}-${parts.month}-${parts.day}`, local_time: `${parts.hour}:${parts.minute}`, weekday: parts.weekday.toLowerCase().slice(0, 3) };
    } catch {
      return {};
    }
  };
  return {
    time_zone: open.time_zone,
    slots: open.slots.slice(0, max).map((s) => ({ start: s.start, end: s.end, ...fmt(s.start) })),
    more: open.slots.length > max,
  };
}

// model: the loadPublicSite model; url: the canonical site URL (no query).
// opts.openSlots: { time_zone, slots } from openSlots.js (the next 7 days), when loaded.
export function siteToAgentJson(model, url, { openSlots = null } = {}) {
  const { provider, site = {}, locations = [], services = [], products = [], reviews = [] } = model;
  const count = Number(provider.review_count) || 0;
  return {
    slug: provider.slug,
    name: provider.name,
    type: typeKey(provider.provider_type),
    type_label: { en: SITE_COPY.en.types[typeKey(provider.provider_type)], es: SITE_COPY.es.types[typeKey(provider.provider_type)] },
    description: siteDescription(model, "es"),
    about: site.about || provider.bio || null,
    url,
    url_en: `${url}?lang=en`,
    markdown_url: `${url}/index.md`,
    whatsapp: site.whatsapp ?? null,
    links: {
      website: safeUrl(provider.website_url),
      instagram: safeUrl(provider.instagram_url),
      facebook: safeUrl(provider.facebook_url),
      google_maps: safeUrl(provider.google_maps_url),
    },
    rating: count > 0 && provider.avg_rating != null ? { average: Number(provider.avg_rating), count } : null,
    locations: locations.map(agentLocation),
    services: services.map(agentService),
    products: products.map(agentProduct),
    reviews: reviews.filter((r) => r.body).map((r) => ({ rating: Number(r.rating) || null, text: r.body })),
    // Free appointments in the next 7 days; null when not loaded, an empty list when none is free or the business
    // does not take bookings in PawPi.
    free_appointments: openSlots ? { days: 7, ...agentSlots(openSlots, 12) } : null,
    booking: "Book in the PawPi app (iPhone). Contact by WhatsApp or phone when listed.",
    source: "PawPi (www.pawpi.info). Data comes from the business's live PawPi listing.",
    schema_org: buildJsonLd(model, url),
  };
}

// One directory search row (search.js) → a result an agent can quote, with links to the full record.
export function searchResultToAgentJson(row, origin) {
  const url = `${origin}/sitio/${row.slug}`;
  const count = Number(row.review_count) || 0;
  return {
    slug: row.slug,
    name: row.name,
    type: typeKey(row.provider_type),
    type_label: SITE_COPY.en.types[typeKey(row.provider_type)],
    description: String(row.tagline || row.bio || "").replace(/\s+/g, " ").trim().slice(0, 200) || null,
    url,
    data_url: `${url}/data.json`,
    address: row.address ?? null,
    lat: row.lat == null ? null : Number(row.lat),
    lng: row.lng == null ? null : Number(row.lng),
    distance_km: row.distance_km == null ? null : Math.round(Number(row.distance_km) * 10) / 10,
    phone: row.phone ?? null,
    whatsapp: row.whatsapp ?? null,
    rating: count > 0 && row.avg_rating != null ? { average: Number(row.avg_rating), count } : null,
    matching_products: (row.products ?? []).map(agentProduct),
    matching_services: (row.services ?? []).map(agentService),
    ...(row.free ? { free_appointments: agentSlots(row.free, 6) } : {}),
  };
}
