import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { inboundConfig, inboundAddressFor, newInboundToken } from "@/app/api/utils/email/inbound";

// This pet's forwarding address (0221): the address a clinic's mail can be sent to so the paperwork lands in PawPi.
//   GET  — the address, creating it on first ask (there is only one possible answer, so nothing asks the owner first).
//   POST — a NEW address: the old token is revoked and stops resolving at once.
//
// Owner-OR-Editor, the same gate as the rest of the medical history: whoever may add records to this dog may also
// give its clinic somewhere to send them. Dormant until receiving is set up (no EMAIL_INBOUND_DOMAIN) → 503 with
// `available: false`, so the app can simply not show the row.
//
// Why the address is per PET and not per owner: see the migration. An address that has to work out which dog a
// message is about would be wrong sometimes, in a medical history, silently.

async function authorize(params) {
  const session = await auth();
  if (!session?.user?.id) {
    return { response: Response.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const callerId = await resolveUserId(session.user.id);
  const gate = await resolvePetLogOwner(callerId, params.id);
  if (gate.error) {
    return { response: Response.json({ error: gate.error }, { status: gate.status }) };
  }
  return { callerId, ownerUserId: gate.ownerUserId, petId: params.id };
}

async function liveAddress(petId) {
  const [row] = await sql`
    SELECT token, created_at, last_used_at FROM pet_inbound_addresses
    WHERE pet_id = ${petId} AND revoked_at IS NULL
  `;
  return row ?? null;
}

async function issue(petId, ownerUserId) {
  const [row] = await sql`
    INSERT INTO pet_inbound_addresses (pet_id, owner_user_id, token)
    VALUES (${petId}, ${ownerUserId}, ${newInboundToken()})
    RETURNING token, created_at, last_used_at
  `;
  return row;
}

async function GET(_request, { params }) {
  try {
    const cfg = inboundConfig();
    if (!cfg) return Response.json({ available: false }, { status: 503 });
    const a = await authorize(params);
    if (a.response) return a.response;

    // The row belongs to the pet's OWNER, not to whoever asked: an Editor is giving out the owner's address, not
    // their own, and the webhook has to land the document in the owner's Documents.
    const row = (await liveAddress(a.petId)) ?? (await issue(a.petId, a.ownerUserId));
    return Response.json({
      available: true,
      address: inboundAddressFor(row.token, cfg.domain),
      created_at: row.created_at,
      last_used_at: row.last_used_at,
    });
  } catch (error) {
    console.error("[GET /api/pets/[id]/inbox-address] Error:", error?.message);
    return Response.json({ error: "Failed to load the address" }, { status: 500 });
  }
}

async function POST(request, { params }) {
  try {
    const cfg = inboundConfig();
    if (!cfg) return Response.json({ available: false }, { status: 503 });
    const a = await authorize(params);
    if (a.response) return a.response;

    const limited = await enforceRateLimit("inbox_address_rotate", request, { userId: a.callerId });
    if (limited) return limited;

    await sql`
      UPDATE pet_inbound_addresses SET revoked_at = now()
      WHERE pet_id = ${a.petId} AND revoked_at IS NULL
    `;
    const row = await issue(a.petId, a.ownerUserId);
    return Response.json({
      available: true,
      address: inboundAddressFor(row.token, cfg.domain),
      created_at: row.created_at,
      last_used_at: null,
    });
  } catch (error) {
    console.error("[POST /api/pets/[id]/inbox-address] Error:", error?.message);
    return Response.json({ error: "Failed to change the address" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
export { wrappedGET as GET, wrappedPOST as POST };
