import sql from "@/app/api/utils/sql";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { adminOnly, functionExists } from "@/app/api/utils/adminOnly";

// GET /api/admin/businesses?q=<listing number | name or slug fragment> — the console's Businesses screen:
// verification status (claim_status) and the history of "this is my business" requests per listing, from
// app_admin_search_businesses() (0169, SECURITY DEFINER, checks claims.read itself). Owner + support (claims.read).
// Never returns a request's evidence or note, nor any email or person's name. At most 50 rows. Before 0169:
// { unavailable: true }.

async function GET(request) {
  try {
    const denied = await adminOnly("claims.read");
    if (denied) return denied;
    const q = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 120);
    if (q.length < 2) return Response.json({ businesses: [] });
    if (!(await functionExists("public.app_admin_search_businesses(text,integer)"))) {
      return Response.json({ unavailable: true });
    }
    const rows = await sql`SELECT * FROM app_admin_search_businesses(${q}::text, 50)`;
    return Response.json({
      businesses: rows.map((r) => ({
        id: r.id,
        name: r.name,
        slug: r.slug,
        provider_type: r.provider_type,
        status: r.status,
        claim_status: r.claim_status,
        source: r.source,
        is_directory_listing: r.is_directory_listing === true,
        owner: r.owner_user_id == null ? null : { id: r.owner_user_id, username: r.owner_username ?? null },
        created_at: r.created_at,
        claims: (Array.isArray(r.claims) ? r.claims : []).map((c) => ({
          id: c.id,
          status: c.status,
          method: c.method ?? null,
          created_at: c.created_at,
          decided_at: c.decided_at ?? null,
          claimant_username: c.claimant_username ?? null,
          decided_by_username: c.decided_by_username ?? null,
        })),
      })),
    });
  } catch (error) {
    console.error("[GET /api/admin/businesses] Error:", error.message);
    return Response.json({ error: "Failed to search businesses" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
