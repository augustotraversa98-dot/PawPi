import sql from "@/app/api/utils/sql";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { adminOnly, functionExists } from "@/app/api/utils/adminOnly";

// GET /api/admin/overview — the console's Overview: counts only, from app_admin_overview() (0167, SECURITY DEFINER with
// its own app_is_admin() check). Admin-only. Before 0167 is applied: { unavailable: true }, never a 500.
// → { counts: { new_users_24h, new_users_7d, new_users_30d, seen_users_7d, seen_users_30d, posts_total, posts_24h,
//               open_reports, pending_business_requests }, oldest_open_report_at, generated_at }

const COUNT_KEYS = [
  "new_users_24h",
  "new_users_7d",
  "new_users_30d",
  "seen_users_7d",
  "seen_users_30d",
  "posts_total",
  "posts_24h",
  "open_reports",
  "pending_business_requests",
];

async function GET() {
  try {
    const denied = await adminOnly("overview.read");
    if (denied) return denied;
    if (!(await functionExists("public.app_admin_overview()"))) {
      return Response.json({ unavailable: true });
    }
    const [row] = await sql`SELECT * FROM app_admin_overview()`;
    const counts = Object.fromEntries(COUNT_KEYS.map((key) => [key, Number(row?.[key]) || 0]));
    return Response.json({
      counts,
      oldest_open_report_at: row?.oldest_open_report_at ?? null,
      generated_at: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[GET /api/admin/overview] Error:", error.message);
    return Response.json({ error: "Failed to load the overview" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
