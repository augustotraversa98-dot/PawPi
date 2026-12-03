import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { AUDIT_ACTIONS } from "@/app/api/utils/adminAudit";

// GET /api/admin/audit-log — the admin audit log (0166), read-only, newest first. Admin-only.
//   ?action=<one of AUDIT_ACTIONS>   filter by action
//   ?actor=<handle or profile id>    filter by who did it
//   ?before=<id>                     keyset page: rows older than this id
//   ?limit=<1..100>                  page size (default 50)
// → { entries: [{ id, created_at, action, target_type, target_id, metadata, actor: { id, username } | null }],
//     next_before: <id> | null }
//
// The table's only policy is SELECT for app_is_admin(), so a non-admin would read zero rows anyway; the explicit check
// gives them a 403 instead. Before 0166 is applied the table does not exist: answer an empty page with
// `unavailable: true` (the screen shows its empty state), never a 500.

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

function parseQuery(url) {
  const params = new URL(url).searchParams;
  const action = params.get("action");
  const actorRaw = (params.get("actor") ?? "").trim().replace(/^@/, "");
  const before = Number(params.get("before"));
  const limit = Number(params.get("limit"));
  return {
    action: AUDIT_ACTIONS.includes(action) ? action : null,
    actorId: /^\d{1,10}$/.test(actorRaw) ? Number(actorRaw) : null,
    actorHandle: actorRaw && !/^\d+$/.test(actorRaw) ? actorRaw.slice(0, 64).toLowerCase() : null,
    before: Number.isSafeInteger(before) && before > 0 ? before : null,
    limit: Number.isInteger(limit) && limit > 0 ? Math.min(limit, MAX_LIMIT) : DEFAULT_LIMIT,
  };
}

async function GET(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = await resolveUserId(session.user.id);
    if (!userId) {
      return Response.json({ error: "Forbidden" }, { status: 403 });
    }
    const [{ is_admin }] = await sql`SELECT app_is_admin() AS is_admin`;
    if (!is_admin) {
      return Response.json({ error: "Forbidden" }, { status: 403 });
    }

    const q = parseQuery(request.url);
    const [{ ready }] = await sql`SELECT to_regclass('public.admin_audit_log') IS NOT NULL AS ready`;
    if (!ready) {
      return Response.json({ entries: [], next_before: null, unavailable: true });
    }

    const rows = await sql`
      SELECT l.id, l.created_at, l.action, l.target_type, l.target_id, l.metadata,
             l.actor_user_id, p.username AS actor_username
      FROM admin_audit_log l
      LEFT JOIN user_profiles p ON p.id = l.actor_user_id
      WHERE (${q.action}::text IS NULL OR l.action = ${q.action}::text)
        AND (${q.actorId}::int IS NULL OR l.actor_user_id = ${q.actorId}::int)
        AND (${q.actorHandle}::text IS NULL OR lower(p.username) = ${q.actorHandle}::text)
        AND (${q.before}::bigint IS NULL OR l.id < ${q.before}::bigint)
      ORDER BY l.id DESC
      LIMIT ${q.limit + 1}
    `;
    const page = rows.slice(0, q.limit);
    return Response.json({
      entries: page.map((r) => ({
        id: Number(r.id),
        created_at: r.created_at,
        action: r.action,
        target_type: r.target_type,
        target_id: r.target_id == null ? null : Number(r.target_id),
        metadata: r.metadata ?? {},
        actor: r.actor_user_id == null ? null : { id: r.actor_user_id, username: r.actor_username ?? null },
      })),
      next_before: rows.length > q.limit ? Number(page[page.length - 1].id) : null,
    });
  } catch (error) {
    console.error("[GET /api/admin/audit-log] Error:", error.message);
    return Response.json({ error: "Failed to load the audit log" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
