import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { num } from "@/app/api/utils/placesQuery";
import { SPECIES_KEYS } from "@/lib/species";
import { PRODUCT_KIND_KEYS, foldText, kindPatterns, searchWords } from "@/lib/productKinds";

// GET /api/shop/products/search — "dog food in stock near me": products a PawPi shop has IN STOCK right now.
//
//   ?q=                    optional free text (e.g. "grain free puppy"). Every word (stopwords dropped, max 5) must
//                          appear in the product's name, brand, category or description.
//   &kind=food|treats|…    optional product kind (lib/productKinds.js), matched on category + name, EN + ES.
//   &species=dog|cat|…     optional; a product tagged for no species (= any pet) also matches.
//   &brand=                optional; matches the brand column or the product name.
//   &max_price=            optional, in cents.
//   &lat=&lng=&radius=     optional geo (radius in km), same contract as /api/services/available.
//   &sort=nearest|cheapest default nearest with geo, cheapest without.
//   &limit=                default 40, max 80.
//   &area=&platform=       optional, only for the anonymous demand signal (see recordDemand).
//
// Returns { items, page } where each item is one product:
//   { id, name, brand, species, category, price_cents, compare_at_cents, currency, stock_qty, stock_updated_at,
//     is_rx, image_url, shop: { id, slug, name, address, lat, lng, distance_km } }
// Only ACTIVE products with stock_qty > 0 of PUBLISHED, non-demo shops. Empty → empty list (no fake data).
//
// Runs as the signed-in owner: shop_products RLS (0037) already shows exactly the active products of published
// shops, so no DEFINER function is needed. brand / species / stock_updated_at come from 0184 and are read through
// to_jsonb(), so this route works (without those facts) before 0184 is applied.

const UNDEFINED_FUNCTION = "42883";
const UNDEFINED_TABLE = "42P01";
const PLATFORMS = new Set(["ios", "android", "web"]);
const DEFAULT_LIMIT = 40;
const MAX_LIMIT = 80;
const CANDIDATES = 200;

function parseLimit(v) {
  const n = Number.parseInt(v ?? "", 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, MAX_LIMIT) : DEFAULT_LIMIT;
}

/**
 * Anonymous demand signal (0182): category 'shop', filter keys only (kind / species as fixed keys, never the typed
 * words or the brand), a coarse area label, and a result count the DB buckets. Skipped when the owner opted out of
 * insights. Best-effort and silently skipped until 0182 is applied.
 */
async function recordDemand({ area, filters, resultCount, platform }) {
  try {
    await withSavepoint(
      () => sql`
        SELECT app_record_demand_signal(
          'shop', ${area}, ${null}::date, ${null}, ${filters}::text[], ${resultCount}, ${platform}
        )
        WHERE COALESCE((
          SELECT c.opted_in FROM insights_consents c
          WHERE c.owner_user_id = current_app_user_id()
          ORDER BY c.created_at DESC, c.id DESC
          LIMIT 1
        ), true)
        -- 0191: the owner's own testing accounts never feed the anonymous demand dataset.
        AND NOT EXISTS (SELECT 1 FROM user_profiles tv WHERE tv.id = current_app_user_id() AND tv.sees_test_data)
      `,
    );
  } catch (e) {
    if (e?.code !== UNDEFINED_FUNCTION && e?.code !== UNDEFINED_TABLE) {
      console.error("[GET /api/shop/products/search] demand signal (non-fatal):", e.message);
    }
  }
}

async function GET(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const kindParam = searchParams.get("kind");
    const kind = PRODUCT_KIND_KEYS.includes(kindParam) ? kindParam : null;
    const speciesParam = searchParams.get("species");
    const species = SPECIES_KEYS.includes(speciesParam) ? speciesParam : null;
    const brand = foldText(searchParams.get("brand")).slice(0, 60) || null;
    const words = searchWords(searchParams.get("q"));
    const maxPrice = num(searchParams.get("max_price"));
    const limit = parseLimit(searchParams.get("limit"));

    const lat = num(searchParams.get("lat"));
    const lng = num(searchParams.get("lng"));
    const radiusKm = num(searchParams.get("radius"));
    const hasGeo = lat != null && lng != null && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
    const applyRadius = hasGeo && radiusKm != null && radiusKm > 0;
    const sort = hasGeo && searchParams.get("sort") !== "cheapest" ? "nearest" : "cheapest";

    const platformParam = searchParams.get("platform");
    const demand = {
      area: (searchParams.get("area") || "").slice(0, 60) || null,
      filters: [
        "in_stock",
        hasGeo ? "near_me" : null,
        kind ? `kind_${kind}` : null,
        species ? `species_${species}` : null,
        brand ? "brand_query" : null,
        words.length ? "text_query" : null,
        maxPrice != null ? "max_price" : null,
      ].filter(Boolean),
      platform: PLATFORMS.has(platformParam) ? platformParam : null,
    };

    // A search with nothing to search for would list every product in the city: ask for at least one thing.
    if (!kind && !species && !brand && words.length === 0) {
      return Response.json({ error: "Say what you are looking for" }, { status: 400 });
    }

    const patterns = kind ? kindPatterns(kind) : null;
    const brandLike = brand ? `%${brand}%` : null;
    const wordLikes = words.map((w) => `%${w}%`);
    const latPad = applyRadius ? radiusKm / 111 : null;
    const lngPad = applyRadius
      ? radiusKm / (111 * Math.max(0.01, Math.cos((lat * Math.PI) / 180)))
      : null;

    // fold(x) = lower-case + common accents stripped, the SQL twin of foldText().
    const rows = await sql`
      WITH sp AS (
        SELECT
          s.id, s.provider_id, s.name, s.description, s.category, s.price_cents, s.compare_at_cents, s.currency,
          s.stock_qty, s.is_rx, s.image_urls, s.updated_at,
          to_jsonb(s) ->> 'brand' AS brand,
          COALESCE(to_jsonb(s) -> 'species', '[]'::jsonb) AS species,
          COALESCE((to_jsonb(s) ->> 'stock_updated_at')::timestamptz, s.updated_at) AS stock_updated_at
        FROM shop_products s
        WHERE s.active = true AND s.stock_qty > 0
      ),
      f AS (
        SELECT sp.*,
          translate(lower(
            coalesce(sp.name, '') || ' ' || coalesce(sp.brand, '') || ' ' || coalesce(sp.category, '') || ' '
            || coalesce(sp.description, '')
          ), 'áéíóúüàèìòùâêîôûäëïö', 'aeiouuaeiouaeiouaeio') AS hay,
          translate(lower(coalesce(sp.name, '') || ' ' || coalesce(sp.category, '')),
            'áéíóúüàèìòùâêîôûäëïö', 'aeiouuaeiouaeiouaeio') AS kind_hay,
          translate(lower(coalesce(sp.name, '') || ' ' || coalesce(sp.brand, '')),
            'áéíóúüàèìòùâêîôûäëïö', 'aeiouuaeiouaeiouaeio') AS brand_hay
        FROM sp
      )
      SELECT
        f.id, f.name, f.brand, f.species, f.category, f.price_cents, f.compare_at_cents, f.currency, f.stock_qty,
        f.stock_updated_at, f.is_rx, f.image_urls[1] AS image_url,
        p.id AS shop_id, p.slug AS shop_slug, p.name AS shop_name,
        loc.lat AS lat, loc.lng AS lng, loc.address AS address,
        (CASE
           WHEN ${hasGeo} AND loc.lat IS NOT NULL AND loc.lng IS NOT NULL THEN
             2 * 6371 * asin(sqrt(
               power(sin(radians((loc.lat - ${lat ?? 0}) / 2)), 2)
               + cos(radians(${lat ?? 0})) * cos(radians(loc.lat))
                 * power(sin(radians((loc.lng - ${lng ?? 0}) / 2)), 2)))
           ELSE NULL
         END) AS distance_km
      FROM f
      JOIN providers p ON p.id = f.provider_id
      LEFT JOIN LATERAL (
        SELECT lat, lng, address
        FROM provider_locations pl
        WHERE pl.provider_id = p.id
        ORDER BY pl.id ASC
        LIMIT 1
      ) loc ON true
      WHERE p.status = 'published'
        AND (p.is_demo IS NOT TRUE OR (p.external_source = 'pawpi_test' AND EXISTS (SELECT 1 FROM user_profiles tv WHERE tv.id = current_app_user_id() AND tv.sees_test_data)))
        AND EXISTS (
          SELECT 1 FROM provider_capabilities pc WHERE pc.provider_id = p.id AND pc.capability = 'shop'
        )
        AND (${patterns}::text[] IS NULL OR f.kind_hay LIKE ANY(${patterns}::text[]))
        AND (${species}::text IS NULL OR f.species = '[]'::jsonb OR f.species ? ${species}::text)
        AND (${brandLike}::text IS NULL OR f.brand_hay LIKE ${brandLike})
        AND f.hay LIKE ALL(${wordLikes}::text[])
        AND (${maxPrice}::bigint IS NULL OR f.price_cents <= ${maxPrice}::bigint)
        AND (
          ${applyRadius ? false : true}
          OR (
            loc.lat IS NOT NULL AND loc.lng IS NOT NULL
            AND loc.lat BETWEEN ${applyRadius ? lat - latPad : null} AND ${applyRadius ? lat + latPad : null}
            AND loc.lng BETWEEN ${applyRadius ? lng - lngPad : null} AND ${applyRadius ? lng + lngPad : null}
          )
        )
      ORDER BY
        ${sort === "nearest" ? sql`distance_km ASC NULLS LAST,` : sql``}
        f.price_cents ASC, f.stock_updated_at DESC, f.id ASC
      LIMIT ${CANDIDATES}
    `;

    const items = rows
      .filter((r) => !applyRadius || r.distance_km == null || Number(r.distance_km) <= radiusKm)
      .map((r) => ({
        id: r.id,
        name: r.name,
        brand: r.brand ?? null,
        species: Array.isArray(r.species) ? r.species : [],
        category: r.category ?? null,
        price_cents: r.price_cents == null ? null : Number(r.price_cents),
        compare_at_cents: r.compare_at_cents == null ? null : Number(r.compare_at_cents),
        currency: r.currency,
        stock_qty: r.stock_qty,
        stock_updated_at: r.stock_updated_at,
        is_rx: r.is_rx === true,
        image_url: r.image_url ?? null,
        shop: {
          id: r.shop_id,
          slug: r.shop_slug,
          name: r.shop_name,
          address: r.address ?? null,
          lat: r.lat ?? null,
          lng: r.lng ?? null,
          distance_km: r.distance_km == null ? null : Number(r.distance_km),
        },
      }));

    const shown = items.slice(0, limit);
    await recordDemand({ ...demand, resultCount: items.length });
    return Response.json({
      items: shown,
      page: { limit, count: shown.length },
      query: { kind, species, brand, words, sort },
    });
  } catch (error) {
    console.error("[GET /api/shop/products/search] Error:", error.message);
    return Response.json({ error: "Failed to search products" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrapper (docs/rls-hardening.md).
const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
