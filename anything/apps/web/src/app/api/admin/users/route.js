import sql from "@/app/api/utils/sql";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { adminOnly, functionExists } from "@/app/api/utils/adminOnly";

// GET /api/admin/users?view=<newest|seen|reported|banned|business|admins>&page=N (no q: the arrival list, 0195) or
// GET /api/admin/users?q=<handle prefix | exact email | id> — the console's Users search, from app_admin_search_users()
// (0167, SECURITY DEFINER with its own app_is_admin() check). Admin-only. Account metadata only: the email is an input,
// never part of the answer; no names, content, pets or health data. At most 50 rows. Before 0167: { unavailable: true }.
// → { users: [{ id, username, created_at, last_seen_at, role, is_admin, banned_at, reports_against }] }
//
// The query string is not logged anywhere (it may be an email address).

const USER_VIEWS = ["newest", "seen", "reported", "banned", "business", "admins"];
const PAGE_SIZE = 50;

async function listUsers(params) {
  const view = USER_VIEWS.includes(params.get("view")) ? params.get("view") : "newest";
  const page = Math.min(Math.max(Number.parseInt(params.get("page") ?? "0", 10) || 0, 0), 2000);
  if (!(await functionExists("public.app_admin_list_users(text,integer,integer)"))) {
    return Response.json({ unavailable: true, list: true });
  }
  const rows = await sql`SELECT * FROM app_admin_list_users(${view}::text, ${PAGE_SIZE}::integer, ${page * PAGE_SIZE}::integer)`;
  return Response.json({
    view,
    page,
    pageSize: PAGE_SIZE,
    total: Number(rows[0]?.total) || 0,
    users: rows.map((r) => ({
      id: r.id,
      username: r.username ?? null,
      created_at: r.created_at,
      last_seen_at: r.last_seen_at ?? null,
      role: r.role,
      is_admin: r.is_admin === true,
      banned_at: r.banned_at ?? null,
      reports_against: Number(r.reports_against) || 0,
      pets: Number(r.pets) || 0,
      posts: Number(r.posts) || 0,
    })),
  });
}

async function GET(request) {
  try {
    const denied = await adminOnly("users.read");
    if (denied) return denied;
    const params = new URL(request.url).searchParams;
    const q = (params.get("q") ?? "").trim().slice(0, 320);
    // No search: the list the screen shows on arrival (0195 app_admin_list_users), by view, 50 a page.
    if (q.length === 0) return listUsers(params);
    if (q.length < 2) {
      return Response.json({ users: [] });
    }
    if (!(await functionExists("public.app_admin_search_users(text,integer)"))) {
      return Response.json({ unavailable: true });
    }
    const rows = await sql`SELECT * FROM app_admin_search_users(${q}::text, 50)`;
    return Response.json({
      users: rows.map((r) => ({
        id: r.id,
        username: r.username ?? null,
        created_at: r.created_at,
        last_seen_at: r.last_seen_at ?? null,
        role: r.role,
        is_admin: r.is_admin === true,
        banned_at: r.banned_at ?? null,
        reports_against: Number(r.reports_against) || 0,
      })),
    });
  } catch (error) {
    console.error("[GET /api/admin/users] Error:", error.message);
    return Response.json({ error: "Failed to search accounts" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
