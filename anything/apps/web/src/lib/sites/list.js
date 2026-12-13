// PawPi Sites: the list of live business sites, for the sitemap (src/app/api/utils/siteSitemap.js).
//
// Same filter as loadPublicSite (load.js): a LIVE site of a PUBLISHED provider. Runs with no identity in scope, so RLS
// (0173 provider_sites_read) shows nothing else either. undefined_table (42P01, 0173 not applied yet) → empty list.
import sql from "@/app/api/utils/sql";
import { SITE_SLUG_RE } from "@/lib/sites/load";

const UNDEFINED_TABLE = "42P01";
// A sitemap file holds at most 50,000 URLs; each site is two (Spanish + English).
const MAX_SITES = 20000;

export async function listLiveSites() {
  try {
    const rows = await sql`
      SELECT p.slug, GREATEST(s.updated_at, s.published_at) AS updated_at,
        -- Its adoptable pets' pages (/sitio/<slug>/adoptar/<id>, 0038: available ones of a published provider are public).
        ARRAY(
          SELECT a.id FROM adoptable_listings a
          WHERE a.provider_id = p.id AND a.status = 'available' AND a.hidden_at IS NULL
          ORDER BY a.created_at DESC LIMIT 200
        ) AS pet_ids
      FROM providers p
      JOIN provider_sites s ON s.provider_id = p.id
      WHERE p.status = 'published' AND s.status = 'live' AND s.published_at IS NOT NULL
      ORDER BY p.slug ASC
      LIMIT ${MAX_SITES}
    `;
    return rows.filter((row) => typeof row.slug === "string" && SITE_SLUG_RE.test(row.slug));
  } catch (e) {
    if (e?.code === UNDEFINED_TABLE) return [];
    throw e;
  }
}
