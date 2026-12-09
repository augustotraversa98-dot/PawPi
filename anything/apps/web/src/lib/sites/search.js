// PawPi Sites directory search, for AI agents: GET /sitios.json and the MCP tool search_pet_businesses.
//
// Searches ONLY businesses that chose to be on the open web: a PUBLISHED provider with a LIVE site (provider_sites,
// 0173), the same filter as the public site and the sitemap. Runs with no identity in scope, so RLS shows nothing
// private either. Products: active and not prescription-only, like the site. undefined_table (42P01, 0173 not applied
// yet) → no results.
//
// parseSearchParams() validates the input (pure, tested); searchLiveSites() runs the query.
import sql from "@/app/api/utils/sql";
import { SITE_SLUG_RE } from "@/lib/sites/load";
import { SITE_COPY } from "@/lib/sites/copy";

const UNDEFINED_TABLE = "42P01";

export const BUSINESS_TYPES = Object.keys(SITE_COPY.en.types).filter((t) => t !== "other");
export const MAX_RESULTS = 20;
const DEFAULT_RESULTS = 10;
const MAX_QUERY = 100;
const MAX_RADIUS_KM = 200;
const MATCHES_PER_BUSINESS = 5;

function num(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function truthy(value) {
  return value === true || value === "1" || value === "true" || value === "yes";
}

// Raw input (query string values or MCP tool arguments) → { params } or { error }.
export function parseSearchParams(input = {}) {
  const q = typeof input.q === "string" ? input.q.replace(/\s+/g, " ").trim().slice(0, MAX_QUERY) : "";
  const rawTypes = Array.isArray(input.type) ? input.type : typeof input.type === "string" ? input.type.split(",") : [];
  const types = rawTypes.map((t) => String(t).trim().toLowerCase()).filter(Boolean);
  const unknown = types.filter((t) => !BUSINESS_TYPES.includes(t));
  if (unknown.length > 0) return { error: `type must be one of: ${BUSINESS_TYPES.join(", ")}` };

  const lat = num(input.lat);
  const lng = num(input.lng);
  if ((lat === null) !== (lng === null)) return { error: "lat and lng go together" };
  if (lat !== null && (lat < -90 || lat > 90 || lng < -180 || lng > 180)) return { error: "lat/lng out of range" };
  let radiusKm = num(input.radius_km);
  if (radiusKm !== null && (radiusKm <= 0 || lat === null)) return { error: "radius_km needs lat and lng and must be > 0" };
  if (radiusKm !== null) radiusKm = Math.min(radiusKm, MAX_RADIUS_KM);

  const limitN = Number.parseInt(input.limit ?? "", 10);
  const limit = Number.isFinite(limitN) && limitN > 0 ? Math.min(limitN, MAX_RESULTS) : DEFAULT_RESULTS;

  return {
    params: {
      q: q || null,
      types: types.length > 0 ? [...new Set(types)] : null,
      lat,
      lng,
      radiusKm,
      inStock: truthy(input.in_stock),
      limit,
    },
  };
}

// q → an ILIKE pattern with % and _ taken literally.
export function likePattern(q) {
  return q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
}

export async function searchLiveSites(params) {
  const { q, types, lat, lng, radiusKm, inStock, limit } = params;
  const like = likePattern(q);
  const hasGeo = lat !== null && lng !== null;
  try {
    const rows = await sql`
      SELECT p.id, p.slug, p.name, p.provider_type, s.tagline, p.bio, s.whatsapp,
        loc.name AS location_name, loc.address, loc.lat, loc.lng, loc.phone, loc.distance_km,
        (SELECT ROUND(AVG(r.rating)::numeric, 1) FROM provider_reviews r WHERE r.provider_id = p.id AND r.hidden_at IS NULL) AS avg_rating,
        (SELECT COUNT(*)::int FROM provider_reviews r WHERE r.provider_id = p.id AND r.hidden_at IS NULL) AS review_count
      FROM providers p
      JOIN provider_sites s ON s.provider_id = p.id
      LEFT JOIN LATERAL (
        SELECT l.name, l.address, l.lat, l.lng, l.phone,
          CASE WHEN ${hasGeo} AND l.lat IS NOT NULL AND l.lng IS NOT NULL THEN
            2 * 6371 * asin(sqrt(
              power(sin(radians((l.lat - ${lat ?? 0}) / 2)), 2)
              + cos(radians(${lat ?? 0})) * cos(radians(l.lat))
                * power(sin(radians((l.lng - ${lng ?? 0}) / 2)), 2)))
          END AS distance_km
        FROM provider_locations l
        WHERE l.provider_id = p.id
        ORDER BY distance_km ASC NULLS LAST, l.created_at ASC
        LIMIT 1
      ) loc ON true
      WHERE p.status = 'published' AND s.status = 'live'
        AND (${types}::text[] IS NULL OR p.provider_type = ANY(${types}::text[]))
        AND (${radiusKm}::float8 IS NULL OR loc.distance_km <= ${radiusKm}::float8)
        AND (
          ${like}::text IS NULL
          OR p.name ILIKE ${like} OR p.bio ILIKE ${like} OR s.tagline ILIKE ${like} OR s.about ILIKE ${like}
          OR EXISTS (
            SELECT 1 FROM provider_services ps
            WHERE ps.provider_id = p.id AND ps.active = true AND (ps.name ILIKE ${like} OR ps.description ILIKE ${like})
          )
          OR EXISTS (
            SELECT 1 FROM shop_products sp
            WHERE sp.provider_id = p.id AND sp.active = true AND sp.is_rx = false
              AND (sp.name ILIKE ${like} OR sp.description ILIKE ${like} OR sp.category ILIKE ${like}
                   OR (to_jsonb(sp)->>'brand') ILIKE ${like})
          )
        )
        AND (
          NOT ${inStock}
          OR EXISTS (
            SELECT 1 FROM shop_products sp
            WHERE sp.provider_id = p.id AND sp.active = true AND sp.is_rx = false AND sp.stock_qty > 0
              AND (${like}::text IS NULL OR sp.name ILIKE ${like} OR sp.description ILIKE ${like}
                   OR sp.category ILIKE ${like} OR (to_jsonb(sp)->>'brand') ILIKE ${like})
          )
        )
      ORDER BY loc.distance_km ASC NULLS LAST, p.name ASC
      LIMIT ${limit}
    `;
    const found = rows.filter((row) => typeof row.slug === "string" && SITE_SLUG_RE.test(row.slug));
    if (found.length === 0) return [];
    const ids = found.map((row) => row.id);

    // What matched inside each business: its products (in stock first) and services that fit the text.
    const [products, services] = await Promise.all([
      sql`
        SELECT provider_id, name, description, category, price_cents, currency, in_stock, brand, image_url FROM (
          SELECT sp.provider_id, sp.name, sp.description, sp.category, sp.price_cents, sp.currency,
            (sp.stock_qty > 0) AS in_stock, to_jsonb(sp)->>'brand' AS brand, sp.image_urls[1] AS image_url,
            row_number() OVER (PARTITION BY sp.provider_id ORDER BY (sp.stock_qty > 0) DESC, sp.is_featured DESC, sp.sort_order ASC, sp.id ASC) AS n
          FROM shop_products sp
          WHERE sp.provider_id = ANY(${ids}::int[]) AND sp.active = true AND sp.is_rx = false
            AND (NOT ${inStock} OR sp.stock_qty > 0)
            AND (${like}::text IS NULL OR sp.name ILIKE ${like} OR sp.description ILIKE ${like}
                 OR sp.category ILIKE ${like} OR (to_jsonb(sp)->>'brand') ILIKE ${like})
        ) x WHERE n <= ${MATCHES_PER_BUSINESS}
      `,
      sql`
        SELECT provider_id, name, description, duration_min, price_cents FROM (
          SELECT ps.provider_id, ps.name, ps.description, ps.duration_min, ps.price_cents,
            row_number() OVER (PARTITION BY ps.provider_id ORDER BY ps.is_featured DESC, ps.sort_order ASC, ps.id ASC) AS n
          FROM provider_services ps
          WHERE ps.provider_id = ANY(${ids}::int[]) AND ps.active = true
            AND (${like}::text IS NULL OR ps.name ILIKE ${like} OR ps.description ILIKE ${like})
        ) x WHERE n <= ${MATCHES_PER_BUSINESS}
      `,
    ]);
    return found.map((row) => ({
      ...row,
      products: products.filter((p) => p.provider_id === row.id),
      services: services.filter((s) => s.provider_id === row.id),
    }));
  } catch (e) {
    if (e?.code === UNDEFINED_TABLE) return [];
    throw e;
  }
}
