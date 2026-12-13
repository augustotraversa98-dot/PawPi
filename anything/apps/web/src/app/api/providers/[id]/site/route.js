import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { requireProviderRole, ProviderAuthError, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { loadSiteForProvider } from "@/lib/sites/load";
import { readSitePatch } from "@/lib/sites/patch";
import { SITE_URL } from "@/lib/brand/tokens";

// /api/providers/[id]/site — the business's PawPi Site (provider_sites, 0173).
//   GET   any active staff: the site settings, its public URL and what the generator found (counts), plus
//         `available: false` while the table is not applied to the database yet.
//   PATCH owner|admin: { theme?, tagline?, about?, whatsapp?, brand_color?, accent_color?, font_pair?, status? } — creates the row on first save.
//         brand_color ("#rrggbb" or null, 0193) is the business's own colour; before 0193 is applied it is not saved and
//         the answer carries brand_color_unavailable: true (the rest still saves).
//         status 'live' needs a PUBLISHED provider (the site reads the public listing).
// Phase 1 has no billing: going live is free while the feature is in beta (Phase 2 adds the subscription gate).

const UNDEFINED_TABLE = "42P01";
const UNDEFINED_COLUMN = "42703";

function summary(model) {
  return {
    available: model.available !== false,
    exists: Boolean(model.exists),
    url: `${SITE_URL}/sitio/${model.provider.slug}`,
    provider_status: model.provider.status,
    site: {
      status: model.site.status,
      theme: model.site.theme,
      tagline: model.site.tagline,
      about: model.site.about,
      whatsapp: model.site.whatsapp,
      brand_color: model.site.brand_color ?? null,
      accent_color: model.site.accent_color ?? null,
      font_pair: model.site.font_pair ?? null,
      published_at: model.site.published_at,
    },
    counts: {
      services: model.services.length,
      products: model.products.length,
      reviews: Number(model.provider.review_count) || 0,
      locations: model.locations.length,
      hasLogo: Boolean(model.provider.logo_url),
      hasCover: Boolean(model.provider.cover_image_url),
      hasBio: Boolean(model.provider.bio),
    },
  };
}

async function authorize(params, roles) {
  const session = await auth();
  if (!session?.user?.id) return { response: Response.json({ error: "Unauthorized" }, { status: 401 }) };
  const userId = await resolveUserId(session.user.id);
  if (userId === null) return { response: Response.json({ error: "User profile not found" }, { status: 404 }) };
  await requireProviderRole(params.id, userId, roles);
  return { userId };
}

async function GET(request, { params }) {
  try {
    const { response } = await authorize(params, ALL_PROVIDER_ROLES);
    if (response) return response;
    const model = await loadSiteForProvider(params.id);
    if (!model) return Response.json({ error: "Provider not found" }, { status: 404 });
    return Response.json(summary(model));
  } catch (e) {
    if (e instanceof ProviderAuthError) return Response.json({ error: e.message }, { status: e.status ?? 403 });
    console.error("[GET /api/providers/[id]/site] Error:", e?.message);
    return Response.json({ error: "Failed to load the site" }, { status: 500 });
  }
}

async function PATCH(request, { params }) {
  try {
    const { response } = await authorize(params, ["owner", "admin"]);
    if (response) return response;

    let body;
    try {
      body = await request.json();
    } catch {
      return Response.json({ error: "Invalid body" }, { status: 422 });
    }
    const { values, error } = readSitePatch(body);
    if (error) return Response.json({ error }, { status: 422 });

    if (values.status === "live") {
      const rows = await sql`SELECT status FROM providers WHERE id = ${params.id}`;
      if (rows.length === 0) return Response.json({ error: "Provider not found" }, { status: 404 });
      if (rows[0].status !== "published") {
        return Response.json({ error: "Publish your business profile first" }, { status: 409 });
      }
    }

    const v = {
      theme: values.theme ?? null,
      tagline: values.tagline ?? null,
      about: values.about ?? null,
      whatsapp: values.whatsapp ?? null,
      status: values.status ?? null,
    };
    const has = (key) => key in values;
    // Upsert: the first save creates the row (defaults: draft; the look from the business type, see defaultThemeFor). Each column changes only when sent.
    try {
      await sql`
        INSERT INTO provider_sites (provider_id, theme, tagline, about, whatsapp, status, published_at)
        VALUES (
          ${params.id},
          COALESCE(
            ${v.theme}::text,
            (SELECT CASE WHEN provider_type = 'shop' THEN 'jugueton' ELSE 'calido' END FROM providers WHERE id = ${params.id}),
            'calido'
          ),
          ${v.tagline},
          ${v.about},
          ${v.whatsapp},
          ${v.status ?? "draft"},
          CASE WHEN ${v.status}::text = 'live' THEN now() END
        )
        ON CONFLICT (provider_id) DO UPDATE SET
          theme = CASE WHEN ${has("theme")}::boolean THEN EXCLUDED.theme ELSE provider_sites.theme END,
          tagline = CASE WHEN ${has("tagline")}::boolean THEN EXCLUDED.tagline ELSE provider_sites.tagline END,
          about = CASE WHEN ${has("about")}::boolean THEN EXCLUDED.about ELSE provider_sites.about END,
          whatsapp = CASE WHEN ${has("whatsapp")}::boolean THEN EXCLUDED.whatsapp ELSE provider_sites.whatsapp END,
          status = CASE WHEN ${has("status")}::boolean THEN EXCLUDED.status ELSE provider_sites.status END,
          published_at = CASE
            WHEN ${has("status")}::boolean AND EXCLUDED.status = 'live' AND provider_sites.status <> 'live' THEN now()
            ELSE provider_sites.published_at
          END,
          updated_at = now()
      `;
    } catch (e) {
      if (e?.code === UNDEFINED_TABLE) {
        return Response.json({ error: "Websites are not available yet" }, { status: 503 });
      }
      throw e;
    }

    // The look columns (brand_color 0193, accent_color + font_pair 0205), each in its own SAVEPOINT: before a column
    // exists, the rest is saved and that one is not (the answer says so).
    let colourUnavailable = false;
    const updates = {
      brand_color: () => sql`UPDATE provider_sites SET brand_color = ${values.brand_color}, updated_at = now() WHERE provider_id = ${params.id}`,
      accent_color: () => sql`UPDATE provider_sites SET accent_color = ${values.accent_color}, updated_at = now() WHERE provider_id = ${params.id}`,
      font_pair: () => sql`UPDATE provider_sites SET font_pair = ${values.font_pair}, updated_at = now() WHERE provider_id = ${params.id}`,
    };
    for (const [column, update] of Object.entries(updates)) {
      if (!has(column)) continue;
      try {
        await withSavepoint(update);
      } catch (e) {
        if (e?.code !== UNDEFINED_COLUMN) throw e;
        colourUnavailable = true;
      }
    }

    const model = await loadSiteForProvider(params.id);
    return Response.json({ ...summary(model), ...(colourUnavailable ? { brand_color_unavailable: true } : {}) });
  } catch (e) {
    if (e instanceof ProviderAuthError) return Response.json({ error: e.message }, { status: e.status ?? 403 });
    console.error("[PATCH /api/providers/[id]/site] Error:", e?.message);
    return Response.json({ error: "Failed to save the site" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
const wrappedPATCH = withRequestContext(PATCH);
export { wrappedGET as GET, wrappedPATCH as PATCH };
