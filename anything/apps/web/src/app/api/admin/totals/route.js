import sql from "@/app/api/utils/sql";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { adminOnly, functionExists } from "@/app/api/utils/adminOnly";

// GET /api/admin/totals?days=30 — the Overview's all-time totals and one row per day (Buenos Aires calendar), from
// app_admin_totals() + app_admin_daily() (0195, SECURITY DEFINER, each checks overview.read itself). Counts only: no
// account, name, content or health data. Demo/test accounts and businesses and the directory's system account are left
// out. Before 0195: { unavailable: true }, never a 500.
// → { totals: { accounts_total, accounts_banned, pets_total, posts_total, businesses_total, businesses_published,
//               businesses_verified, directory_listings, bookings_total, bookings_30d, pending_claims },
//     daily: [{ day, new_accounts, new_pets, new_posts, new_bookings }], days, generated_at }

const TOTAL_KEYS = [
  "accounts_total",
  "accounts_banned",
  "pets_total",
  "posts_total",
  "businesses_total",
  "businesses_published",
  "businesses_verified",
  "directory_listings",
  "bookings_total",
  "bookings_30d",
  "pending_claims",
];
const DAY_KEYS = ["new_accounts", "new_pets", "new_posts", "new_bookings"];

async function GET(request) {
  try {
    const denied = await adminOnly("overview.read");
    if (denied) return denied;
    const days = Math.min(Math.max(Number.parseInt(new URL(request.url).searchParams.get("days") ?? "30", 10) || 30, 1), 90);
    if (!(await functionExists("public.app_admin_totals()")) || !(await functionExists("public.app_admin_daily(integer)"))) {
      return Response.json({ unavailable: true });
    }
    const [row] = await sql`SELECT * FROM app_admin_totals()`;
    const dailyRows = await sql`SELECT * FROM app_admin_daily(${days}::integer)`;
    return Response.json({
      totals: Object.fromEntries(TOTAL_KEYS.map((key) => [key, Number(row?.[key]) || 0])),
      daily: dailyRows.map((r) => ({
        day: typeof r.day === "string" ? r.day.slice(0, 10) : new Date(r.day).toISOString().slice(0, 10),
        ...Object.fromEntries(DAY_KEYS.map((key) => [key, Number(r[key]) || 0])),
      })),
      days,
      generated_at: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[GET /api/admin/totals] Error:", error.message);
    return Response.json({ error: "Failed to load the totals" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
