import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { jsonRows } from "@/app/api/utils/jsonRows";

// Same page size as GET /api/providers/[id]/reviews (DEFAULT_LIMIT), whose first page this seeds.
const REVIEWS_PAGE = 20;

// A single published provider's PUBLIC profile (docs/provider-design.md §4 item 5).
// Viewable by any logged-in user. Returns public business info + the provider's
// provider_locations + its ACTIVE provider_services (active=true only).
//
// DISTINCT from 4a's GET /api/providers/[id]: that one is membership-gated and
// returns the staff list. This is public, published-only, and never returns staff,
// owner identity (owner_user_profile_id), or any pet data. A draft (unpublished)
// slug → 404. Like /discover, it MUST NOT read care_access_grants.
//
// Auth: session required (401); no per-user scoping, so no resolveUserId /
// requireProviderRole.
async function GET(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const slug = params.slug;

    // Storefront paging for the posts feed (ticket 2.22) — same shape as /api/posts.
    const { searchParams } = new URL(request.url);
    const limit = Math.min(
      Math.max(parseInt(searchParams.get("postsLimit") || "20", 10) || 20, 1),
      50,
    );
    const offset = Math.max(
      parseInt(searchParams.get("postsOffset") || "0", 10) || 0,
      0,
    );

    // PERF (opening a business still took ~2.4 s in Dec 2026): the nine reads below used to be nine statements in a
    // Promise.all. On the request's connection porsager sends a parameterised statement it has not prepared yet as
    // Parse+Describe, WAITS, then Bind+Execute, and those never overlap (docs/perf-audit-2026-10-23.md §6.1), so a
    // business page cost ~18 round trips to sa-east-1 (~130 ms each). They are now ONE statement: the provider row and one
    // json column per list, each list the same SELECT as before. Numerics are cast to text and timestamps revived
    // (utils/jsonRows.js), so every row reads exactly as before.
    //
    // A draft / unknown slug: the provider CTE is empty, so the provider column is NULL and we 404 below.
    const [row] = await sql`
      WITH prov AS (
        SELECT id FROM providers WHERE slug = ${slug} AND status = 'published'
      )
      SELECT
        -- Public business fields only - the owner and status columns are excluded from the
        -- projection. avg_rating + review_count (ticket 2.2) come from correlated subqueries over
        -- provider_reviews; no reviews -> avg_rating NULL + review_count 0.
        (SELECT to_jsonb(x) FROM (
          SELECT
            p.id, p.slug, p.name, p.provider_type, p.bio, p.logo_url, p.cover_image_url,
            p.website_url, p.instagram_url, p.facebook_url, p.google_maps_url,
            p.storefront_section_order,
            p.claim_status,
            (SELECT ROUND(AVG(r.rating)::numeric, 1) FROM provider_reviews r WHERE r.provider_id = p.id)::text AS avg_rating,
            (SELECT COUNT(*)::int FROM provider_reviews r WHERE r.provider_id = p.id) AS review_count
          FROM providers p
          WHERE p.id = (SELECT id FROM prov)
          LIMIT 1
        ) x) AS provider,
        (SELECT COALESCE(jsonb_agg(x ORDER BY x._ord), '[]'::jsonb) FROM (
          SELECT id, name, address, lat::text AS lat, lng::text AS lng, hours_json, phone, pet_policy,
                 row_number() OVER (ORDER BY created_at ASC) AS _ord
          FROM provider_locations
          WHERE provider_id = (SELECT id FROM prov)
        ) x) AS locations,
        -- Only active services surface.
        (SELECT COALESCE(jsonb_agg(x ORDER BY x._ord), '[]'::jsonb) FROM (
          SELECT id, name, description, duration_min, price_cents, deposit_cents, payment_policy, image_urls, active,
                 is_featured, sort_order,
                 row_number() OVER (ORDER BY is_featured DESC, sort_order ASC, created_at ASC) AS _ord
          FROM provider_services
          WHERE provider_id = (SELECT id FROM prov) AND active = true
        ) x) AS services,
        -- Capabilities (ticket 2.1) - the services this published provider offers, public.
        (SELECT COALESCE(jsonb_agg(capability ORDER BY capability ASC), '[]'::jsonb)
          FROM provider_capabilities
          WHERE provider_id = (SELECT id FROM prov)) AS capabilities,
        -- Storefront ITEMS (ticket 2.22) - this provider's ACTIVE shop products (public catalog summary).
        (SELECT COALESCE(jsonb_agg(x ORDER BY x._ord), '[]'::jsonb) FROM (
          SELECT id, name, description, image_urls, price_cents, currency, category, is_rx, is_featured, sort_order,
                 compare_at_cents,
                 row_number() OVER (ORDER BY is_featured DESC, sort_order ASC, created_at DESC, id DESC) AS _ord
          FROM shop_products
          WHERE provider_id = (SELECT id FROM prov) AND active = true
        ) x) AS products,
        -- Storefront POSTS (ticket 2.22) - non-deleted, newest first, paginated.
        -- Moderation (Guideline 1.2): hidden_at IS NULL drops posts "removed by us".
        -- author_user_id is surfaced so the mobile ModerationMenu can Block the author; is_own
        -- (author = the caller) lets that menu hide Report on the staff member's own post.
        -- comment_count (Phase C) counts visible comments per post in the same statement.
        (SELECT COALESCE(jsonb_agg(x ORDER BY x._ord), '[]'::jsonb) FROM (
          SELECT pp.id, pp.body, pp.image_urls, pp.created_at, pp.author_user_id,
                 (pp.author_user_id = current_app_user_id()) AS is_own,
                 (SELECT count(*)::int FROM provider_post_comments c
                   WHERE c.post_id = pp.id AND c.deleted_at IS NULL AND c.hidden_at IS NULL) AS comment_count,
                 row_number() OVER (ORDER BY pp.created_at DESC, pp.id DESC) AS _ord
          FROM provider_posts pp
          WHERE pp.provider_id = (SELECT id FROM prov) AND pp.deleted_at IS NULL AND pp.hidden_at IS NULL
          ORDER BY pp.created_at DESC, pp.id DESC
          LIMIT ${limit} OFFSET ${offset}
        ) x) AS posts,
        -- Social stats (ticket 2.93) over this provider's visible posts: postsCount, total paws
        -- (likes) and total visible comments ("barks") - across ALL its posts, not just the page.
        (SELECT to_jsonb(x) FROM (
          WITH vp AS (
            SELECT id FROM provider_posts
            WHERE provider_id = (SELECT id FROM prov) AND deleted_at IS NULL AND hidden_at IS NULL
          )
          SELECT
            (SELECT count(*)::int FROM vp) AS posts_count,
            (SELECT count(*)::int FROM provider_post_paws pw JOIN vp ON vp.id = pw.post_id) AS paws_count,
            (SELECT count(*)::int FROM provider_post_comments c JOIN vp ON vp.id = c.post_id
              WHERE c.deleted_at IS NULL AND c.hidden_at IS NULL) AS barks_count,
            -- (AUDIT_2026-12 A-41) Carried here too so BusinessStatRow doesn't need its own
            -- /follow round trip just to show the count (same GET /follow computes this).
            (SELECT count(*)::int FROM provider_follows WHERE provider_id = (SELECT id FROM prov)) AS followers_count
        ) x) AS stats,
        -- Walk packages (ticket B2) - this walker's ACTIVE prepaid packs (public offerings).
        (SELECT COALESCE(jsonb_agg(x ORDER BY x._ord), '[]'::jsonb) FROM (
          SELECT id, walks_count, price_cents, currency,
                 row_number() OVER (ORDER BY walks_count ASC, created_at ASC) AS _ord
          FROM walk_packages
          WHERE provider_id = (SELECT id FROM prov) AND active = true
        ) x) AS walk_packages,
        -- First page of reviews, same projection + moderation as GET /api/providers/[id]/reviews, so the
        -- app can show them with the page instead of asking again once it knows the provider id.
        (SELECT COALESCE(jsonb_agg(x ORDER BY x._ord), '[]'::jsonb) FROM (
          SELECT
            r.id, r.provider_id, r.pet_id, r.rating, r.body, r.created_at,
            NULLIF(BTRIM(up.full_name), '') AS reviewer_name,
            pet.name AS pet_name,
            row_number() OVER (ORDER BY r.created_at DESC) AS _ord
          FROM provider_reviews r
          LEFT JOIN user_profiles up ON up.id = r.owner_user_id
          LEFT JOIN pets pet ON pet.id = r.pet_id
          WHERE r.provider_id = (SELECT id FROM prov)
            AND r.hidden_at IS NULL
            AND NOT app_user_is_blocked(current_app_user_id(), r.owner_user_id)
          ORDER BY r.created_at DESC
          LIMIT ${REVIEWS_PAGE}
        ) x) AS reviews
    `;
    const strip = (r) => {
      const { _ord, ...rest } = r;
      return rest;
    };
    const providers = row?.provider ? [row.provider] : [];
    const locations = jsonRows(row?.locations).map(strip);
    const services = jsonRows(row?.services).map(strip);
    const capabilityRows = (Array.isArray(row?.capabilities) ? row.capabilities : []).map((capability) => ({ capability }));
    const products = jsonRows(row?.products).map(strip);
    const posts = jsonRows(row?.posts, ["created_at"]).map(strip);
    const statsRows = row?.stats ? [row.stats] : [];
    const walkPackages = jsonRows(row?.walk_packages).map(strip);
    const reviews = jsonRows(row?.reviews, ["created_at"]).map(strip);

    if (!providers || providers.length === 0) {
      return Response.json({ error: "Provider not found" }, { status: 404 });
    }
    const provider = providers[0];

    const capabilities = (capabilityRows ?? []).map((r) => r.capability);
    const statsRow = statsRows?.[0] ?? {};
    const postsCount = statsRow.posts_count ?? 0;
    const pawsCount = statsRow.paws_count ?? 0;
    const barksCount = statsRow.barks_count ?? 0;
    const followersCount = statsRow.followers_count ?? 0;
    const postsWithCounts = (posts ?? []).map((p) => ({
      ...p,
      comment_count: p.comment_count ?? 0,
    }));

    return Response.json({
      provider,
      locations: locations ?? [],
      services: services ?? [],
      capabilities,
      products: products ?? [],
      walk_packages: walkPackages ?? [],
      reviews: reviews ?? [],
      posts: postsWithCounts,
      stats: { postsCount, pawsCount, barksCount, followersCount },
    });
  } catch (error) {
    console.error("[GET /api/providers/public/[slug]] Error:", error.message);
    return Response.json(
      { error: "Failed to fetch provider" },
      { status: 500 },
    );
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md). Read-only, so the response
// does not wait for COMMIT's round trip (deferCommit, same as the other hot GETs).
const wrappedGET = withRequestContext(GET, { deferCommit: true });
export { wrappedGET as GET };
