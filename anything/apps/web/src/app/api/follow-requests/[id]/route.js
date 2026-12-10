import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { withRateLimit } from "@/app/api/utils/rateLimit";
import { safeNotify } from "@/app/api/utils/notify";
import { privacySchemaReady } from "@/app/api/utils/petPrivacy";

// POST /api/follow-requests/[id]  { action: "accept" | "decline" }
// The owner (or family) of a private account's dog answers a follow request (migration 0191).
//   accept  → app_accept_follow_request (DEFINER) turns it into a follow; the asker gets "accepted your request".
//   decline → the request is removed; the asker is not told (as on other social apps: it just stays unanswered for them).
// 404 when there is no such request this caller may answer (another person's dog, already answered, cancelled).
async function POST(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const requestId = /^\d+$/.test(String(params?.id ?? "")) ? parseInt(params.id, 10) : null;
    if (requestId === null) {
      return Response.json({ error: "Invalid request id" }, { status: 400 });
    }
    const body = await request.json().catch(() => ({}));
    const action = body?.action;
    if (action !== "accept" && action !== "decline") {
      return Response.json({ error: "action must be 'accept' or 'decline'" }, { status: 400 });
    }
    if (!(await privacySchemaReady())) {
      return Response.json({ error: "Not available yet" }, { status: 503 });
    }
    const userId = await resolveUserId(session.user.id);
    if (userId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }

    if (action === "decline") {
      const gone = await sql`
        DELETE FROM pet_follow_requests
        WHERE id = ${requestId} AND app_user_manages_pet(target_pet_id)
        RETURNING id
      `;
      if (gone.length === 0) {
        return Response.json({ error: "Request not found" }, { status: 404 });
      }
      return Response.json({ ok: true, status: "declined" });
    }

    // Read the dog first: the request row is gone once accepted.
    const req = await sql`
      SELECT target_pet_id FROM pet_follow_requests
      WHERE id = ${requestId} AND app_user_manages_pet(target_pet_id)
      LIMIT 1
    `;
    if (req.length === 0) {
      return Response.json({ error: "Request not found" }, { status: 404 });
    }
    const rows = await sql`SELECT app_accept_follow_request(${requestId}) AS requester_user_id`;
    const requesterUserId = rows?.[0]?.requester_user_id ?? null;
    if (requesterUserId === null) {
      return Response.json({ error: "Request not found" }, { status: 404 });
    }
    await safeNotify({
      recipient: requesterUserId,
      actor: userId,
      type: "follow_accepted",
      // The dog they can now see: a tap opens its profile.
      subjectRef: String(req[0].target_pet_id),
      body: "accepted your follow request",
    });
    return Response.json({ ok: true, status: "accepted" });
  } catch (error) {
    console.error("[POST /api/follow-requests/[id]] Error:", error?.message);
    return Response.json({ error: "Failed to answer the request" }, { status: 500 });
  }
}

const wrappedPOST = withRequestContext(withRateLimit("follow_toggle", POST));
export { wrappedPOST as POST };
