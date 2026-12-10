import sql from "./sql";
import { auth } from "@/auth";
import { resolveUserId } from "./currentUser";
import { adminEmailAllowed } from "./adminEmailDomain";

// Admin console permissions (docs/admin-console-roles.md, migration 0168). The table lives in the database
// (app_admin_can); this list is only what the API asks for and what GET /api/admin/me reports.
export const ADMIN_PERMISSIONS = [
  "overview.read",
  "users.read",
  "reports.read",
  "reports.act",
  "claims.read",
  "claims.decide",
  "audit.read",
];

// Once app_admin_can() is seen in this database it stays (migrations are never rolled back), so the check can skip the
// probe from then on. Until then every admin is treated as an owner, which is the behaviour before roles existed.
let rolesReady = false;

/** Test seam. */
export function __resetAdminRolesProbe() {
  rolesReady = false;
}

/**
 * Whether the caller (identity already stamped by withRequestContext) may use `permission`. One query in the steady
 * state. Before 0168: app_is_admin(). Throws only on a database error (callers already turn that into a 500).
 */
export async function adminAllowed(permission) {
  // No specific permission: any console role (app_is_admin()).
  if (!permission) {
    const [{ is_admin }] = await sql`SELECT app_is_admin() AS is_admin`;
    return is_admin === true;
  }
  if (rolesReady) {
    const [{ allowed }] = await sql`SELECT app_admin_can(${permission}::text) AS allowed`;
    return allowed === true;
  }
  const [row] = await sql`
    SELECT app_is_admin() AS is_admin,
           to_regprocedure('public.app_admin_can(text)') IS NOT NULL AS roles_ready
  `;
  if (!row?.is_admin) return false;
  if (row.roles_ready !== true) return true;
  rolesReady = true;
  const [{ allowed }] = await sql`SELECT app_admin_can(${permission}::text) AS allowed`;
  return allowed === true;
}

/**
 * The check every admin endpoint starts with: 401 without a session, 403 for anyone without `permission` (a non-admin
 * included). Returns that Response, or null when the caller may go on. Run inside withRequestContext.
 */
export async function adminOnly(permission) {
  const session = await auth();
  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const userId = await resolveUserId(session.user.id);
  if (!userId) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }
  // ADMIN_EMAIL_DOMAINS (adminEmailDomain.js): an admin signed in with an address on another domain is a non-admin here.
  if (!adminEmailAllowed(session.user.email)) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }
  if (!(await adminAllowed(permission))) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }
  return null;
}

// True when a function from a hand-applied migration is in this database yet (`signature` like 'public.f(text)').
export async function functionExists(signature) {
  const [{ ready }] = await sql`SELECT to_regprocedure(${signature}) IS NOT NULL AS ready`;
  return ready === true;
}
