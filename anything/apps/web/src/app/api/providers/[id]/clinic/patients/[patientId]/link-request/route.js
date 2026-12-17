import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { withRateLimit } from "@/app/api/utils/rateLimit";

// Asking the family to link a patient the clinic already has to a pet they already have in PawPi (migration 0222).
//   POST    ask. The account is found from the email on the clinic's own client card: the clinic never types it, and it
//           is never answered back, so a clinic cannot learn whether an address has an account by trying one.
//   DELETE  take the question back.
// The clinic can never link a pet by itself: accepting is the family's, through /api/clinic-link-requests.

const REFUSALS = {
  forbidden: [403, "You can't ask for patients of this business."],
  patient_not_found: [404, "Patient not found"],
  already_linked: [409, "This patient is already linked to a PawPi pet."],
  deceased: [409, "This patient is marked as deceased."],
  no_email: [400, "This client has no valid email. Add one first."],
  no_account: [409, "Nobody with that email has a PawPi account yet. Invite them instead."],
  declined_before: [409, "The owner already said no for this pet."],
};
const refuse = (result) =>
  Response.json(
    { error: REFUSALS[result][1], code: `clinic_link_${result}` },
    { status: REFUSALS[result][0] },
  );

async function authorize(params) {
  const session = await auth();
  if (!session?.user?.id) return { response: Response.json({ error: "Unauthorized" }, { status: 401 }) };
  const userId = await resolveUserId(session.user.id);
  if (userId === null) return { response: Response.json({ error: "User profile not found" }, { status: 404 }) };
  await requireProviderRole(params.id, userId, ALL_PROVIDER_ROLES);
  const patientId = Number(params.patientId);
  if (!Number.isInteger(patientId) || patientId <= 0) return { response: refuse("patient_not_found") };
  return { providerId: Number(params.id), patientId };
}

const missing = (error) => /app_clinic_link_|clinic_link_requests/.test(error?.message ?? "");

function handled(error, where) {
  if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
  if (missing(error)) {
    return Response.json(
      { error: "Linking is not available yet.", code: "clinic_link_unavailable" },
      { status: 503 },
    );
  }
  console.error(`[${where} /api/providers/[id]/clinic/patients/[patientId]/link-request] Error:`, error.message);
  return Response.json({ error: "Failed to update the request" }, { status: 500 });
}

async function POST(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const [{ asked }] = await withSavepoint(
      () => sql`SELECT app_clinic_link_request(${a.providerId}, ${a.patientId}) AS asked`,
    );
    if (asked.result === "already_asked") {
      return Response.json({ request: { id: asked.request_id, status: "pending" } }, { status: 200 });
    }
    if (asked.result !== "asked") return refuse(asked.result);
    return Response.json({ request: { id: asked.request_id, status: "pending" } }, { status: 201 });
  } catch (error) {
    return handled(error, "POST");
  }
}

async function DELETE(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const [row] = await sql`
      SELECT id FROM clinic_link_requests
      WHERE patient_id = ${a.patientId} AND provider_id = ${a.providerId} AND status = 'pending'
      LIMIT 1`;
    if (!row) return Response.json({ cancelled: false }, { status: 200 });
    const [{ cancelled }] = await withSavepoint(
      () => sql`SELECT app_clinic_link_cancel(${row.id}) AS cancelled`,
    );
    if (cancelled.result === "forbidden") return refuse("forbidden");
    return Response.json({ cancelled: cancelled.result === "cancelled", status: cancelled.result });
  } catch (error) {
    return handled(error, "DELETE");
  }
}

const wrappedPOST = withRequestContext(withRateLimit("clinic_link_request", POST));
const wrappedDELETE = withRequestContext(DELETE);
export { wrappedPOST as POST, wrappedDELETE as DELETE };
