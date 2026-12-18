import sql from "@/app/api/utils/sql";
import { deliverClinicCarePlans } from "@/app/api/utils/clinicCarePlans";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { withRateLimit } from "@/app/api/utils/rateLimit";

// The family's side of "a clinic asks to link a pet" (migration 0222).
//   GET   what the bell opens on: the clinic's name, the pet as that clinic writes it, and my own pets — the ones of
//         that same name first, because two animals of one name is the normal case.
//   POST  { request_id, pet_id?, accept } — accepting names which of my pets it is. Nothing is shared with the clinic
//         here: "keep sharing?" is asked afterwards and goes through /api/care-access/grants like any other share.

const REFUSALS = {
  forbidden: [404, "Request not found"],
  patient_not_found: [404, "Request not found"],
  already_linked: [409, "That record is already linked to a pet."],
  not_your_pet: [403, "That pet isn't yours."],
  pet_taken: [409, "That clinic already has a history for this pet."],
  species_differs: [409, "That record is for a different kind of animal."],
  accepted: [409, "You already answered this."],
  declined: [409, "You already answered this."],
  cancelled: [410, "The clinic took this request back."],
};
const refuse = (result) => {
  const known = REFUSALS[result] ?? [400, "This request can't be answered."];
  return Response.json({ error: known[1], code: `clinic_link_${result}` }, { status: known[0] });
};

const missing = (error) => /app_clinic_link_|clinic_link_requests/.test(error?.message ?? "");
const unavailable = () =>
  Response.json({ error: "Linking is not available yet.", code: "clinic_link_unavailable" }, { status: 503 });

async function me() {
  const session = await auth();
  if (!session?.user?.id) return { response: Response.json({ error: "Unauthorized" }, { status: 401 }) };
  const userId = await resolveUserId(session.user.id);
  if (userId === null) return { response: Response.json({ error: "User profile not found" }, { status: 404 }) };
  return { userId };
}

async function GET() {
  try {
    const a = await me();
    if (a.response) return a.response;
    const [{ requests }] = await sql`SELECT app_clinic_link_pending() AS requests`;
    return Response.json({ requests }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (missing(error)) return Response.json({ requests: [] }, { headers: { "Cache-Control": "no-store" } });
    console.error("[GET /api/clinic-link-requests] Error:", error.message);
    return Response.json({ error: "Failed to load the requests" }, { status: 500 });
  }
}

async function POST(request) {
  try {
    const a = await me();
    if (a.response) return a.response;
    const body = (await request.json().catch(() => null)) ?? {};
    const requestId = Number(body.request_id);
    if (!Number.isInteger(requestId) || requestId <= 0) return refuse("forbidden");
    const accept = body.accept === true;
    const petId = accept ? Number(body.pet_id) : null;
    if (accept && (!Number.isInteger(petId) || petId <= 0)) {
      return Response.json(
        { error: "Say which of your pets it is.", code: "clinic_link_pet_required" },
        { status: 400 },
      );
    }

    const [{ decided }] = await withSavepoint(
      () => sql`SELECT app_clinic_link_decide(${requestId}, ${petId}, ${accept}) AS decided`,
    );
    // A request that was already answered comes back as its own status with nothing else: only a fresh accept carries
    // the pet, so that is what tells the two apart.
    if (decided.result === "accepted" && decided.pet_id != null) {
      // What the clinic left waiting for them (0225): their reminders arrive now, to accept or decline.
      // Never in the way of the answer: the link is made, and anything not delivered stays waiting.
      const asked = await withSavepoint(() => sql`SELECT patient_id FROM clinic_link_requests WHERE id = ${requestId}`).catch(() => null);
      if (asked?.[0]?.patient_id) await deliverClinicCarePlans({ patientId: asked[0].patient_id, actor: null });
      return Response.json({ accepted: true, pet_id: decided.pet_id, provider_id: decided.provider_id });
    }
    if (decided.result === "declined") return Response.json({ accepted: false });
    return refuse(decided.result);
  } catch (error) {
    if (missing(error)) return unavailable();
    console.error("[POST /api/clinic-link-requests] Error:", error.message);
    return Response.json({ error: "Failed to answer the request" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(withRateLimit("clinic_link_decide", POST));
export { wrappedGET as GET, wrappedPOST as POST };
