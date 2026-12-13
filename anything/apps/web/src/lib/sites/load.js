// PawPi Sites: read the site model (provider + its live PawPi data) from the database.
//
// Two readers:
//   • loadPublicSite(slug): the public page. Runs with NO identity in scope, so RLS returns only a PUBLISHED provider
//     with a LIVE site, its active services/products and its visible reviews (0024 / 0028 / 0037 / 0173 policies).
//   • loadSiteForProvider(providerId): the panel preview. Runs inside the panel request's identity scope, so active
//     staff also see a draft site (and a draft provider).
// Both return null when there is nothing to show. undefined_table (42P01, provider_sites not applied yet) → null.

import sql from "@/app/api/utils/sql";
import { withSavepoint } from "@/app/api/utils/requestContext";

const UNDEFINED_TABLE = "42P01";

export const SITE_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;

// The look a new site starts with: a shop opens as the catalogue ("jugueton", Tienda), everyone else as the booking
// page ("calido"). The owner can switch at any time; this is only the first choice, made from the business type.
export function defaultThemeFor(providerType) {
  return providerType === "shop" ? "jugueton" : "calido";
}

async function loadContent(provider) {
  const [locations, services, products, reviews, pets, posts] = await Promise.all([
    sql`
      SELECT name, address, lat, lng, hours_json, phone
      FROM provider_locations
      WHERE provider_id = ${provider.id}
      ORDER BY created_at ASC
    `,
    sql`
      SELECT id, name, description, duration_min, price_cents
      FROM provider_services
      WHERE provider_id = ${provider.id} AND active = true
      ORDER BY is_featured DESC, sort_order ASC, created_at ASC
      LIMIT 60
    `,
    sql`
      SELECT sp.id, sp.name, sp.description, sp.image_urls[1] AS image_url, sp.price_cents, sp.currency, sp.category,
        (sp.stock_qty > 0) AS in_stock,
        -- brand / stock_updated_at arrive with 0184; read through to_jsonb so this works before and after it.
        to_jsonb(sp)->>'brand' AS brand,
        to_jsonb(sp)->>'stock_updated_at' AS stock_updated_at
      FROM shop_products sp
      WHERE sp.provider_id = ${provider.id} AND sp.active = true AND sp.is_rx = false
      ORDER BY sp.is_featured DESC, sp.sort_order ASC, sp.created_at ASC
      LIMIT 48
    `,
    sql`
      SELECT rating, body, created_at
      FROM provider_reviews
      WHERE provider_id = ${provider.id} AND hidden_at IS NULL AND body IS NOT NULL AND body <> ''
      ORDER BY created_at DESC
      LIMIT 6
    `,
    // Adoption listings (shelters): AVAILABLE ones of a published provider are public (0038 adoptable_listings_read);
    // hidden ones (0065 moderation) are left out.
    withSavepoint(
      () => sql`
        SELECT id, name, breed, age_years, age_months, gender, size, photo_urls[1:6] AS photo_urls, story, good_with_kids,
          good_with_cats, good_with_dogs, vaccination_status, adoption_fee_cents, currency, placement_type, is_urgent
        FROM adoptable_listings
        WHERE provider_id = ${provider.id} AND status = 'available' AND hidden_at IS NULL
        ORDER BY is_urgent DESC, is_featured DESC, created_at DESC
        LIMIT 48
      `,
    ).catch((e) => {
      if (e?.code === UNDEFINED_TABLE) return [];
      throw e;
    }),
    // Photos the business posted on its storefront (0042 provider_posts: a published provider's non-deleted posts are
    // public), newest first: the site's photo gallery.
    withSavepoint(
      () => sql`
        SELECT image_urls[1:4] AS image_urls
        FROM provider_posts
        WHERE provider_id = ${provider.id} AND deleted_at IS NULL AND cardinality(image_urls) > 0
        ORDER BY created_at DESC
        LIMIT 12
      `,
    ).catch((e) => {
      if (e?.code === UNDEFINED_TABLE) return [];
      throw e;
    }),
  ]);
  const photos = [...new Set(posts.flatMap((p) => p.image_urls ?? []))].slice(0, 12);
  return { locations, services, products, reviews, pets, photos };
}

export async function loadPublicSite(slug) {
  if (typeof slug !== "string" || !SITE_SLUG_RE.test(slug)) return null;
  try {
    const rows = await sql`
      SELECT
        p.id, p.slug, p.name, p.provider_type, p.bio, p.logo_url, p.cover_image_url, p.time_zone,
        p.website_url, p.instagram_url, p.facebook_url, p.google_maps_url,
        (SELECT ROUND(AVG(r.rating)::numeric, 1) FROM provider_reviews r WHERE r.provider_id = p.id AND r.hidden_at IS NULL) AS avg_rating,
        (SELECT COUNT(*)::int FROM provider_reviews r WHERE r.provider_id = p.id AND r.hidden_at IS NULL) AS review_count,
        s.status AS site_status, s.theme, s.tagline, s.about, s.whatsapp,
        -- brand_color (0193), accent_color + font_pair (0205): read through to_jsonb so this works before and after them.
        to_jsonb(s)->>'brand_color' AS brand_color,
        to_jsonb(s)->>'accent_color' AS accent_color,
        to_jsonb(s)->>'font_pair' AS font_pair
      FROM providers p
      JOIN provider_sites s ON s.provider_id = p.id
      WHERE p.slug = ${slug} AND p.status = 'published' AND s.status = 'live'
      LIMIT 1
    `;
    if (rows.length === 0) return null;
    return toModel(rows[0], await loadContent(rows[0]));
  } catch (e) {
    if (e?.code === UNDEFINED_TABLE) return null;
    throw e;
  }
}

export async function loadSiteForProvider(providerId) {
  const rows = await sql`
    SELECT
      p.id, p.slug, p.name, p.provider_type, p.bio, p.logo_url, p.cover_image_url, p.time_zone,
      p.website_url, p.instagram_url, p.facebook_url, p.google_maps_url, p.status AS provider_status,
      (SELECT ROUND(AVG(r.rating)::numeric, 1) FROM provider_reviews r WHERE r.provider_id = p.id AND r.hidden_at IS NULL) AS avg_rating,
      (SELECT COUNT(*)::int FROM provider_reviews r WHERE r.provider_id = p.id AND r.hidden_at IS NULL) AS review_count
    FROM providers p
    WHERE p.id = ${providerId}
    LIMIT 1
  `;
  if (rows.length === 0) return null;
  let site = null;
  try {
    // In a SAVEPOINT: a missing table must not abort the request's transaction (the content reads follow).
    const siteRows = await withSavepoint(
      () => sql`
        SELECT status AS site_status, theme, tagline, about, whatsapp, published_at, updated_at,
          to_jsonb(provider_sites)->>'brand_color' AS brand_color,
          to_jsonb(provider_sites)->>'accent_color' AS accent_color,
          to_jsonb(provider_sites)->>'font_pair' AS font_pair
        FROM provider_sites
        WHERE provider_id = ${providerId}
        LIMIT 1
      `,
    );
    site = siteRows[0] ?? null;
  } catch (e) {
    if (e?.code !== UNDEFINED_TABLE) throw e;
    return { ...toModel(rows[0], await loadContent(rows[0])), available: false };
  }
  return { ...toModel({ ...rows[0], ...(site ?? {}) }, await loadContent(rows[0])), available: true, exists: site !== null };
}

function toModel(row, content) {
  return {
    provider: {
      id: row.id,
      slug: row.slug,
      name: row.name,
      provider_type: row.provider_type,
      bio: row.bio,
      logo_url: row.logo_url,
      cover_image_url: row.cover_image_url,
      website_url: row.website_url,
      instagram_url: row.instagram_url,
      facebook_url: row.facebook_url,
      google_maps_url: row.google_maps_url,
      time_zone: row.time_zone ?? null,
      status: row.provider_status ?? "published",
      avg_rating: row.avg_rating,
      review_count: row.review_count,
    },
    site: {
      status: row.site_status ?? "draft",
      theme: row.theme ?? defaultThemeFor(row.provider_type),
      tagline: row.tagline ?? null,
      about: row.about ?? null,
      whatsapp: row.whatsapp ?? null,
      brand_color: row.brand_color ?? null,
      accent_color: row.accent_color ?? null,
      font_pair: row.font_pair ?? null,
      published_at: row.published_at ?? null,
    },
    ...content,
  };
}
