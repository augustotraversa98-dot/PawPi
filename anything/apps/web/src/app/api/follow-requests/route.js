import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { privacySchemaReady } from "@/app/api/utils/petPrivacy";

// GET /api/follow-requests — pending requests to follow the caller's dogs (a private account, migration 0192), newest
// first, for the bell. Each row: the request id, which of the caller's dogs it is for, and the asking dog's public card
// (name, handle, photo) with its owner's display name. Only the target side sees them here (the owner, or family of the
// dog); RLS on pet_follow_requests scopes them as well. Requests from someone either side has blocked are left out.
// Before 0192 is applied: { requests: [], available: false }.
async function GET() {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!(await privacySchemaReady())) {
      return Response.json({ requests: [], available: false });
    }
    const requests = await sql`
      SELECT
        r.id,
        r.created_at,
        r.target_pet_id,
        tp.name AS target_pet_name,
        r.requester_pet_id,
        rp.name AS requester_pet_name,
        rp.handle AS requester_pet_handle,
        rp.avatar_url AS requester_pet_avatar,
        -- PRIVACY (QA 2026-10-16 bug 04): the display name only, never the username.
        NULLIF(BTRIM(u.full_name), '') AS requester_name
      FROM pet_follow_requests r
      JOIN pets rp ON rp.id = r.requester_pet_id
      JOIN pets tp ON tp.id = r.target_pet_id
      LEFT JOIN user_profiles u ON u.id = r.requester_user_id
      WHERE app_user_manages_pet(r.target_pet_id)
        -- A family member never answers a request from their own dog (0203: no self-approval); the owner does.
        AND NOT (app_user_manages_pet(r.requester_pet_id) AND tp.owner_user_id <> current_app_user_id())
        AND NOT app_user_is_blocked(current_app_user_id(), r.requester_user_id)
        AND NOT app_user_is_blocked(current_app_user_id(), rp.owner_user_id)
      ORDER BY r.created_at DESC, r.id DESC
      LIMIT 100
    `;
    return Response.json({ requests, available: true });
  } catch (error) {
    console.error("[GET /api/follow-requests] Error:", error?.message);
    return Response.json({ error: "Failed to load follow requests" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
