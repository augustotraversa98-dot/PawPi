import sql from "@/app/api/utils/sql";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { ADMIN_PERMISSIONS, adminOnly, functionExists } from "@/app/api/utils/adminOnly";

// GET /api/admin/me — the caller's console role and permissions, so the console shows only the sections they can open.
// Any admin. → { role: 'owner' | 'moderator' | 'support', permissions: [...] }. Before 0168: every admin is an owner.
// This is a convenience for the menu, not the access check: every admin endpoint checks its own permission.
async function GET() {
  try {
    const denied = await adminOnly(null);
    if (denied) return denied;
    if (!(await functionExists("public.app_admin_can(text)"))) {
      return Response.json({ role: "owner", permissions: ADMIN_PERMISSIONS });
    }
    const [{ role }] = await sql`SELECT app_admin_role() AS role`;
    const checks = await sql`
      SELECT p.permission, app_admin_can(p.permission) AS allowed
      FROM unnest(${ADMIN_PERMISSIONS}::text[]) AS p(permission)
    `;
    return Response.json({
      role: role ?? "owner",
      permissions: checks.filter((c) => c.allowed === true).map((c) => c.permission),
    });
  } catch (error) {
    console.error("[GET /api/admin/me] Error:", error.message);
    return Response.json({ error: "Failed to load your access" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
