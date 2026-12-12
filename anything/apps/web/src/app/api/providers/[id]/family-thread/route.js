import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import {
  requireProviderRole,
  ProviderAuthError,
  ALL_PROVIDER_ROLES,
} from "@/app/api/utils/providerAuth";
import { withRequestContext } from "@/app/api/utils/requestContext";

// POST /api/providers/[id]/family-thread — body { ownerUserId }. The business opens (or reuses) its conversation with
// a pet's family, from the Historias clínicas list ("Familia: Alex Rivera" → Mensajes). Same shape and safety as
// adoption-applications/[applicationId]/thread (the other provider-initiated start):
//   - any ACTIVE staff of the provider (requireProviderRole);
//   - the family must ALREADY have a relationship with THIS business: a booking with it, or a record they shared /
//     were asked to share (a care_access_grants row of any status). Staff cannot cold-message arbitrary users here;
//   - message_threads RLS (0031) already lets active staff INSERT a thread with the family as owner — no migration;
//   - reuse first: the most recent existing thread between the family and this business (general or booking-tied),
//     else a new general thread (idempotent through idx_message_threads_unique_general).
// Non-integer ids → 404/400 before any SQL.
async function POST(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const providerId = Number(params.id);
    if (!Number.isInteger(providerId)) {
      return Response.json({ error: "Not found" }, { status: 404 });
    }

    let body = {};
    try {
      body = await request.json();
    } catch {
      body = {};
    }
    const ownerUserId = Number(body?.ownerUserId);
    if (!Number.isInteger(ownerUserId) || ownerUserId <= 0) {
      return Response.json({ error: "ownerUserId is required" }, { status: 400 });
    }

    const userId = await resolveUserId(session.user.id);
    if (userId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }
    await requireProviderRole(providerId, userId, ALL_PROVIDER_ROLES);

    // The relationship is the authorization.
    const related = await sql`
      SELECT 1 AS ok
      WHERE EXISTS (
        SELECT 1 FROM vet_appointments
        WHERE provider_id = ${providerId} AND owner_user_id = ${ownerUserId} AND deleted_at IS NULL
      ) OR EXISTS (
        SELECT 1 FROM care_access_grants
        WHERE provider_id = ${providerId} AND owner_user_id = ${ownerUserId}
      )
    `;
    if (related.length === 0) {
      return Response.json({ error: "Family not found" }, { status: 404 });
    }

    const existing = await sql`
      SELECT id, owner_user_id, provider_id, booking_id, created_at, last_message_at
      FROM message_threads
      WHERE owner_user_id = ${ownerUserId} AND provider_id = ${providerId}
      ORDER BY last_message_at DESC NULLS LAST, id DESC
      LIMIT 1
    `;
    if (existing.length > 0) {
      return Response.json({ thread: existing[0], reused: true });
    }

    const created = await sql`
      INSERT INTO message_threads (owner_user_id, provider_id, booking_id)
      VALUES (${ownerUserId}, ${providerId}, NULL)
      RETURNING id, owner_user_id, provider_id, booking_id, created_at, last_message_at
    `;
    return Response.json({ thread: created[0], reused: false }, { status: 201 });
  } catch (e) {
    if (e instanceof ProviderAuthError) {
      return Response.json({ error: e.message }, { status: e.status ?? 403 });
    }
    console.error("[POST /api/providers/[id]/family-thread] Error:", e?.message);
    return Response.json({ error: "Failed to open conversation" }, { status: 500 });
  }
}

const wrappedPOST = withRequestContext(POST);
export { wrappedPOST as POST };
