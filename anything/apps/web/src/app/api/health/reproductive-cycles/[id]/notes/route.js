// /api/health/reproductive-cycles/[id]/notes — add a note to one cycle's thread. Owner-authored only
// for now (vet notes land here once the care-access-grant read/write path for this record ships,
// follow-up phase 2); author_role is always stamped "owner" by this route, never trusted from the body.

import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";

async function POST(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const ownerUserId = await resolveUserId(session.user.id);
    if (ownerUserId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }

    const { id } = await params;
    const body = (await request.json().catch(() => null)) ?? {};
    const text = String(body.body || "").trim();
    if (!text) {
      return Response.json({ error: "body is required" }, { status: 400 });
    }

    const [cycle] = await sql`
      SELECT c.id, c.pet_id, c.owner_user_id FROM pet_reproductive_cycles c
      WHERE c.id = ${id}
        AND (c.owner_user_id = ${ownerUserId} OR app_user_has_pet_family(c.pet_id))
        AND c.deleted_at IS NULL
    `;
    if (!cycle) {
      return Response.json({ error: "Cycle not found" }, { status: 404 });
    }

    const rows = await sql`
      INSERT INTO pet_reproductive_cycle_notes (cycle_id, pet_id, owner_user_id, body, author_role)
      VALUES (${cycle.id}, ${cycle.pet_id}, ${cycle.owner_user_id}, ${text}, 'owner')
      RETURNING *
    `;
    return Response.json({ note: rows[0] }, { status: 201 });
  } catch (error) {
    console.error("[POST /api/health/reproductive-cycles/[id]/notes] Error:", error?.message);
    return Response.json({ error: "Failed to add note" }, { status: 500 });
  }
}

const wrappedPOST = withRequestContext(POST);
export { wrappedPOST as POST };
