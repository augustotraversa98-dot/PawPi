import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import {
  inboundConfig,
  inboundAddressFor,
  newInboundToken,
  expiryDaysFrom,
} from "@/app/api/utils/email/inbound";

// This pet's forwarding address (0221): the address a clinic's mail can be sent to so the paperwork lands in PawPi.
//   GET   — the address if this dog has one. It CREATES NOTHING: opening Medical history used to mint an address
//           nobody had asked for, which (once addresses expire) quietly started the clock on it, and left a live
//           inbound address on every pet anyone had ever looked at. 200 with `address: null` means "none yet".
//   PATCH — how long it lasts (7, 30 or 90 days), WITHOUT changing the address: a clinic that already has it keeps
//           working. Changing the lifetime and losing the address are different intentions and different calls.
//   POST  — issue one: the first, or a replacement. Any live token is revoked first and stops resolving at once, so
//           the app asks before replacing — but creating the first one is nothing to warn about.
//
// Expiry (0224): the address is an ONBOARDING tool — forward the old paperwork once, then the clinic attaches records
// to the profile properly — so a new one lasts 30 days unless the owner says otherwise. An address issued before 0224
// has no expiry at all and is left that way; nobody gets their vet's address cancelled by a deploy.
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
    SELECT token, created_at, last_used_at, expires_at FROM pet_inbound_addresses
    WHERE pet_id = ${petId} AND revoked_at IS NULL
  `;
  return row ?? null;
}

async function issue(petId, ownerUserId, days) {
  const [row] = await sql`
    INSERT INTO pet_inbound_addresses (pet_id, owner_user_id, token, expires_at)
    VALUES (${petId}, ${ownerUserId}, ${newInboundToken()}, now() + make_interval(days => ${days}))
    RETURNING token, created_at, last_used_at, expires_at
  `;
  return row;
}

/** What every answer here looks like, so the app reads one shape whichever call it made. */
function addressPayload(row, cfg) {
  return {
    available: true,
    address: inboundAddressFor(row.token, cfg.domain),
    created_at: row.created_at,
    last_used_at: row.last_used_at ?? null,
    expires_at: row.expires_at ?? null,
  };
}

async function GET(_request, { params }) {
  try {
    const cfg = inboundConfig();
    if (!cfg) return Response.json({ available: false }, { status: 503 });
    const a = await authorize(params);
    if (a.response) return a.response;

    // Read only. Whether this dog should have an address at all is the owner's call, and they make it in the app.
    const row = await liveAddress(a.petId);
    return Response.json(row ? addressPayload(row, cfg) : { available: true, address: null });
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
    const body = await request.json().catch(() => ({}));
    const row = await issue(a.petId, a.ownerUserId, expiryDaysFrom(body?.days));
    return Response.json(addressPayload(row, cfg));
  } catch (error) {
    console.error("[POST /api/pets/[id]/inbox-address] Error:", error?.message);
    return Response.json({ error: "Failed to change the address" }, { status: 500 });
  }
}

// How long the CURRENT address lasts. Counted from now, not from when it was issued, so "90 days" means what the
// owner just asked for rather than a date that may already be behind us.
async function PATCH(request, { params }) {
  try {
    const cfg = inboundConfig();
    if (!cfg) return Response.json({ available: false }, { status: 503 });
    const a = await authorize(params);
    if (a.response) return a.response;

    const body = await request.json().catch(() => ({}));
    const days = expiryDaysFrom(body?.days, null);
    if (days === null) {
      return Response.json({ error: "Pick 7, 30 or 90 days" }, { status: 400 });
    }

    const [row] = await sql`
      UPDATE pet_inbound_addresses
      SET expires_at = now() + make_interval(days => ${days})
      WHERE pet_id = ${a.petId} AND revoked_at IS NULL
      RETURNING token, created_at, last_used_at, expires_at
    `;
    // No live address to change: the app asks for one with GET before it can show this at all.
    if (!row) return Response.json({ error: "There is no address yet" }, { status: 404 });
    return Response.json(addressPayload(row, cfg));
  } catch (error) {
    console.error("[PATCH /api/pets/[id]/inbox-address] Error:", error?.message);
    return Response.json({ error: "Failed to change when it expires" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
const wrappedPATCH = withRequestContext(PATCH);
export { wrappedGET as GET, wrappedPOST as POST, wrappedPATCH as PATCH };
