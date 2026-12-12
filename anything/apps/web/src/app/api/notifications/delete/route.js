import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";

const MAX_IDS = 100;

// POST /api/notifications/delete — delete some of the caller's own notifications (the bell's
// swipe-left). Body: { ids: [..] }. RECIPIENT-SCOPED: the DELETE is bound to the caller's
// user_profiles.id, and the owner RLS DELETE policy (0204) enforces the same, so a user can only
// ever delete THEIR OWN rows. An id that is not theirs (or already gone) is simply not counted.
async function POST(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const userId = await resolveUserId(session.user.id);
    if (userId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }

    const body = (await request.json().catch(() => ({}))) ?? {};
    const ids = Array.isArray(body.ids)
      ? [...new Set(body.ids.filter((n) => Number.isInteger(n) && n > 0))].slice(0, MAX_IDS)
      : [];

    if (ids.length === 0) {
      return Response.json({ error: "Provide ids[]" }, { status: 400 });
    }

    const deleted = await sql`
      DELETE FROM notifications
      WHERE recipient_user_id = ${userId}
        AND id = ANY(${ids})
      RETURNING id
    `;

    return Response.json({ ok: true, deleted: deleted.length });
  } catch (error) {
    console.error("[POST /api/notifications/delete] Error:", error.message);
    return Response.json({ error: "Failed to delete notifications" }, { status: 500 });
  }
}

const wrappedPOST = withRequestContext(POST);
export { wrappedPOST as POST };
