import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { parsePaging } from "@/app/api/utils/paging";
import { num, distanceKm } from "@/app/api/utils/placesQuery";
import { resolveDiscoveryCategory } from "@/app/api/utils/discoveryCategories";

// GET /api/services/discover?q=&category=&neighborhood=&lat=&lng=&radius= — the UNIFIED discovery
// backbone of the Services experience. Returns { items: [...] } where each item is a NORMALIZED,
// typed row merged from TWO sources: PawPi providers (published-provider projection, same as
// /api/providers/discover) and pet-friendly PLACES (the places catalog, 0075). Additive: the
// per-source endpoints (/api/providers/discover, /api/places) stay intact; this is one screen's
// worth of data in a single searchable/filterable/geo-sortable call.
//
// This lives at /api/services/discover, NOT /api/discover — that path is already the social
// Search & Discover feed (pet profiles + moments, ticket 2.25). The unified SERVICES surface is a
// distinct feature and gets its own namespace.
//
// Normalized item shape (per row):
//   { type: 'provider'|'place', id, slug (provider only; null for places), name,
//     capabilities (provider only: [] of capability keys; null for places),
//     category (place only, e.g. 'cafe'; null for providers),
//     lat, lng, address, neighborhood (place only; null for providers),
//     distance_km (present ONLY when lat/lng given),
//     avg_rating, review_count }   // provider → provider_reviews; place → place_reviews (overall)
//
// Category routing (shared taxonomy in utils/discoveryCategories.js):
//   • a PROVIDER category (vet/telehealth/grooming/walking/daycare/sitting/training/shop/adoption/
//     transport/insurance) → filter providers by the backing capability; NO places.
//   • a PLACE category (restaurant/cafe/bakery/brewery/bar/park/hotel/market) → filter places by
//     places.category; NO providers.
//   • 'all' or omitted → BOTH sources.
//   • an unknown category → neither source (empty list).
//
// q          → ILIKE on name across BOTH sources (bound, never interpolated).
// neighborhood → filters PLACES only. Providers are city-wide SERVICES (not a single physical
//                venue), so they are returned regardless of neighborhood — a provider is relevant to
//                every neighborhood it serves. (This mirrors the /api/providers/discover contract,
//                which has no neighborhood concept.)
// geo        → when lat/lng are valid, each item with coords gets a distance_km and the MERGED list
//              sorts nearest-first (items without coords sort last), mirroring providers/discover.
//              ?radius (km) additionally bounds each source via a bounding box. No geo → name order.
//
// Auth: a session is required (401 otherwise); reads are unscoped public browse (published providers
// + published, non-deleted places). Ratings are public aggregates — no owner/pet/consent data.
// RLS R1-rollout: the handler runs under withRequestContext (request-scoped DB identity).

async function GET(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);

    const q = searchParams.get("q") || null;
    const qLike = q ? `%${q}%` : null;
    const neighborhood = searchParams.get("neighborhood") || null;

    const { includeProviders, includePlaces, capability, placeCategory } =
      resolveDiscoveryCategory(searchParams.get("category"));

    // Geo (?lat/&lng/&radius) — same contract as providers/discover + places. radius is in km; when
    // present it bounds each source via a bounding box (1° lat ≈ 111km; lng shrinks by cos(lat)).
    const lat = num(searchParams.get("lat"));
    const lng = num(searchParams.get("lng"));
    const radiusKm = num(searchParams.get("radius"));
    const hasGeo =
      lat != null &&
      lng != null &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180;
    const applyRadius = hasGeo && radiusKm != null && radiusKm > 0;

    // Paging (AUDIT_2026-09 A-14): ?limit / ?offset apply PER SOURCE (providers, places), so a
    // merged page holds at most 2×limit items. Distance is computed in SQL so nearest-first
    // paging is exact within each source.
    const { limit, offset } = parsePaging(searchParams);

    const latPad = applyRadius ? radiusKm / 111 : null;
    const lngPad = applyRadius
      ? radiusKm / (111 * Math.max(0.01, Math.cos((lat * Math.PI) / 180)))
      : null;
    const latMin = applyRadius ? lat - latPad : null;
    const latMax = applyRadius ? lat + latPad : null;
    const lngMin = applyRadius ? lng - lngPad : null;
    const lngMax = applyRadius ? lng + lngPad : null;

    // ── Providers + Places ── two independent sources (mirrors /api/providers/discover and
    // /api/places respectively) run CONCURRENTLY instead of sequentially: neither query depends
    // on the other's result, and the 'all' category (the default/no-category request) needs both,
    // so awaiting them one after another was doubling the DB round-trip for that request shape.
    // postgres.js pipelines concurrently-issued queries on the same connection, so this is safe to
    // do even though both run inside the request's single transaction (withRequestContext).
    const [providerRows, placeRows] = await Promise.all([
      // ── Providers ── published-provider projection (mirrors /api/providers/discover):
      // capabilities[] + primary location (lowest-id via LATERAL) + avg_rating/review_count over
      // provider_reviews as correlated subqueries. neighborhood is NOT applied here (providers are
      // city-wide).
      includeProviders
        ? sql`
            SELECT
              p.id, p.slug, p.name,
              (SELECT ROUND(AVG(r.rating)::numeric, 1) FROM provider_reviews r WHERE r.provider_id = p.id) AS avg_rating,
              (SELECT COUNT(*)::int FROM provider_reviews r WHERE r.provider_id = p.id) AS review_count,
              (SELECT COALESCE(array_agg(pc.capability ORDER BY pc.capability), ARRAY[]::text[])
                 FROM provider_capabilities pc WHERE pc.provider_id = p.id) AS capabilities,
              loc.lat AS lat,
              loc.lng AS lng,
              loc.address AS address,
              loc.hours_json AS hours_json,
              (CASE
                 WHEN ${hasGeo} AND loc.lat IS NOT NULL AND loc.lng IS NOT NULL THEN
                   2 * 6371 * asin(sqrt(
                     power(sin(radians((loc.lat - ${lat ?? 0}) / 2)), 2)
                     + cos(radians(${lat ?? 0})) * cos(radians(loc.lat))
                       * power(sin(radians((loc.lng - ${lng ?? 0}) / 2)), 2)))
                 ELSE NULL
               END) AS distance_km
            FROM providers p
            LEFT JOIN LATERAL (
              SELECT lat, lng, address, hours_json
              FROM provider_locations pl
              WHERE pl.provider_id = p.id
              ORDER BY pl.id ASC
              LIMIT 1
            ) loc ON true
            WHERE p.status = 'published'
              -- A name with no letters at all (an imported "." listing topped Suggested, QA 2026-12-12) is not shown.
              AND p.name ~ '[[:alpha:]]'
              -- Exclude demo/seed providers (0111); only the owner's testing accounts (0191) see the marked test businesses.
              AND (p.is_demo IS NOT TRUE OR (p.external_source = 'pawpi_test' AND EXISTS (SELECT 1 FROM user_profiles tv WHERE tv.id = current_app_user_id() AND tv.sees_test_data)))
              -- Require an actual pet-care capability (vet/grooming/walking/etc.) — this is
              -- what keeps capability-less directory rows (e.g. provider_type='pet_friendly'
              -- dog-friendly cafes/restaurants seeded by 0124/load_master.mjs, which
              -- deliberately carry NO provider_capabilities row) out of the unfiltered "All"
              -- merge. When ?category picks a specific capability, only that one must match;
              -- when unfiltered, ANY capability qualifies (i.e. any real pet-care provider).
              AND EXISTS (
                SELECT 1 FROM provider_capabilities pc
                WHERE pc.provider_id = p.id
                  AND (${capability}::text IS NULL OR pc.capability = ${capability})
              )
              AND (${qLike}::text IS NULL OR p.name ILIKE ${qLike})
              AND (
                ${applyRadius ? false : true}
                OR (
                  loc.lat IS NOT NULL AND loc.lng IS NOT NULL
                  AND loc.lat BETWEEN ${latMin} AND ${latMax}
                  AND loc.lng BETWEEN ${lngMin} AND ${lngMax}
                )
              )
            ORDER BY distance_km ASC NULLS LAST, p.name ASC
            LIMIT ${limit} OFFSET ${offset}
          `
        : [],
      // ── Places ── published, non-deleted catalog (0075) with avg_rating/review_count over
      // place_reviews (overall_rating, non-deleted) as correlated subqueries. neighborhood +
      // category (as placeCategory) are exact filters here.
      includePlaces
        ? sql`
            SELECT
              pl.id, pl.name, pl.category, pl.neighborhood, pl.address, pl.lat, pl.lng,
              (SELECT ROUND(AVG(r.overall_rating)::numeric, 1) FROM place_reviews r
                 WHERE r.place_id = pl.id AND r.deleted_at IS NULL) AS avg_rating,
              (SELECT COUNT(*)::int FROM place_reviews r
                 WHERE r.place_id = pl.id AND r.deleted_at IS NULL) AS review_count,
              (CASE
                 WHEN ${hasGeo} AND pl.lat IS NOT NULL AND pl.lng IS NOT NULL THEN
                   2 * 6371 * asin(sqrt(
                     power(sin(radians((pl.lat - ${lat ?? 0}) / 2)), 2)
                     + cos(radians(${lat ?? 0})) * cos(radians(pl.lat))
                       * power(sin(radians((pl.lng - ${lng ?? 0}) / 2)), 2)))
                 ELSE NULL
               END) AS distance_km
            FROM places pl
            WHERE pl.status = 'published'
              AND pl.deleted_at IS NULL
              AND pl.name ~ '[[:alpha:]]'
              AND (${qLike}::text IS NULL OR pl.name ILIKE ${qLike})
              AND (${placeCategory}::text IS NULL OR pl.category = ${placeCategory})
              AND (${neighborhood}::text IS NULL OR pl.neighborhood = ${neighborhood})
              AND (
                ${applyRadius ? false : true}
                OR (
                  pl.lat IS NOT NULL AND pl.lng IS NOT NULL
                  AND pl.lat BETWEEN ${latMin} AND ${latMax}
                  AND pl.lng BETWEEN ${lngMin} AND ${lngMax}
                )
              )
            ORDER BY distance_km ASC NULLS LAST, pl.name ASC
            LIMIT ${limit} OFFSET ${offset}
          `
        : [],
    ]);

    // Normalize both sources to the unified typed row. slug/capabilities are provider-only;
    // category/neighborhood are place-only — the other side is null so callers get a stable shape.
    const providerItems = providerRows.map((r) => ({
      type: "provider",
      id: r.id,
      slug: r.slug,
      name: r.name,
      capabilities: r.capabilities ?? [],
      category: null,
      lat: r.lat,
      lng: r.lng,
      address: r.address,
      neighborhood: null,
      // hours_json powers the client "open now" filter (providers only). Free-form jsonb, may
      // be null; places carry no hours (null) and are always treated as included.
      hours_json: r.hours_json ?? null,
      avg_rating: r.avg_rating,
      review_count: r.review_count,
      distance_km: r.distance_km == null ? null : Number(r.distance_km),
    }));

    const placeItems = placeRows.map((r) => ({
      type: "place",
      id: r.id,
      slug: null,
      name: r.name,
      capabilities: null,
      category: r.category,
      lat: r.lat,
      lng: r.lng,
      address: r.address,
      neighborhood: r.neighborhood,
      hours_json: null, // places carry no hours → always "included" by the open-now filter
      avg_rating: r.avg_rating,
      review_count: r.review_count,
      distance_km: r.distance_km == null ? null : Number(r.distance_km),
    }));

    const merged = [...providerItems, ...placeItems];

    // No geo → unified NAME order across both sources (each source arrived name-sorted; the merge
    // needs a single re-sort). With geo → attach distance_km and re-sort nearest-first; coord-less
    // items sort last (and were already excluded from any source when ?radius is set).
    const page = {
      limit,
      offset,
      count: merged.length,
      hasMore: providerItems.length === limit || placeItems.length === limit,
    };
    if (!hasGeo) {
      const items = merged.map(({ distance_km, ...it }) => it);
      items.sort((a, b) => a.name.localeCompare(b.name));
      return Response.json({ items, page });
    }

    // distance_km was computed in SQL per source; the merge only needs the single re-sort.
    const items = [...merged].sort(
      (a, b) => (a.distance_km ?? Infinity) - (b.distance_km ?? Infinity),
    );

    return Response.json({ items, page });
  } catch (error) {
    console.error("[GET /api/services/discover] Error:", error.message);
    return Response.json(
      { error: "Failed to fetch discovery results" },
      { status: 500 },
    );
  }
}

// RLS R1-rollout: identity-scoped wrapper (docs/rls-hardening.md). Handler body unchanged.
const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
