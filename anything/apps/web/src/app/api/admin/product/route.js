import sql from "@/app/api/utils/sql";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { adminOnly, functionExists } from "@/app/api/utils/adminOnly";
import { buildProductInsights } from "@/lib/admin/productInsights";

// GET /api/admin/product?days=30&platform=ios|android — the console's Product tab: funnels and drop-offs, screens (views,
// time, exits, errors, slowness, taps), exit screens, paths between screens, taps, features, forms and errors, from the
// anonymous daily counters (0196 app_admin_product + app_admin_product_daily, SECURITY DEFINER, overview.read). Counts
// of events only: no install, session or account id ever reaches this route. Before 0196: { unavailable: true }.

const PLATFORMS = ["ios", "android"];
const DAY_CHOICES = [7, 30, 90];

async function GET(request) {
  try {
    const denied = await adminOnly("overview.read");
    if (denied) return denied;
    const params = new URL(request.url).searchParams;
    const asked = Number.parseInt(params.get("days") ?? "30", 10);
    const days = DAY_CHOICES.includes(asked) ? asked : 30;
    const platform = PLATFORMS.includes(params.get("platform")) ? params.get("platform") : null;
    if (
      !(await functionExists("public.app_admin_product(integer,text)")) ||
      !(await functionExists("public.app_admin_product_daily(integer,text)"))
    ) {
      return Response.json({ unavailable: true });
    }
    const rows = await sql`SELECT * FROM app_admin_product(${days}::integer, ${platform}::text)`;
    const dailyRows = await sql`SELECT * FROM app_admin_product_daily(${days}::integer, ${platform}::text)`;
    return Response.json({
      days,
      platform,
      ...buildProductInsights(rows),
      daily: dailyRows.map((r) => ({
        day: typeof r.day === "string" ? r.day.slice(0, 10) : new Date(r.day).toISOString().slice(0, 10),
        sessions: Number(r.sessions) || 0,
        screen_views: Number(r.screen_views) || 0,
        errors: Number(r.errors) || 0,
        exits: Number(r.exits) || 0,
      })),
      generated_at: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[GET /api/admin/product] Error:", error.message);
    return Response.json({ error: "Failed to load product analytics" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
