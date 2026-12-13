import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import {
  clinicUnavailableResponse,
  isMissingClinicTable,
  normalizeClient,
  patchFields,
  CLIENT_PATCH_FIELDS,
} from "@/app/api/utils/clinicFile";

// One client of the clinic file (migration 0210):
//   GET     the client with their patients
//   PATCH   edit the client
//   DELETE  soft-delete (deleted_at). Their patients and history stay, so nothing is lost by a mis-tap; a patient
//           keeps pointing at the client row.
//
// ALL_PROVIDER_ROLES, like the client list. Every query filters by provider_id as well as by id, so an id from
// another clinic simply does not match.

async function authorize(params) {
  const session = await auth();
  if (!session?.user?.id) {
    return { response: Response.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const userId = await resolveUserId(session.user.id);
  if (userId === null) {
    return { response: Response.json({ error: "User profile not found" }, { status: 404 }) };
  }
  await requireProviderRole(params.id, userId, ALL_PROVIDER_ROLES);
  const clientId = Number(params.clientId);
  if (!Number.isInteger(clientId) || clientId <= 0) {
    return { response: Response.json({ error: "client_invalid", code: "client_invalid" }, { status: 400 }) };
  }
  return { userId, providerId: params.id, clientId };
}

const notFound = () =>
  Response.json({ error: "client_not_found", code: "client_not_found" }, { status: 404 });

async function GET(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, clientId } = a;

    try {
      const rows = await sql`
        SELECT * FROM clinic_clients
        WHERE id = ${clientId} AND provider_id = ${providerId} AND deleted_at IS NULL
        LIMIT 1
      `;
      if (rows.length === 0) return notFound();
      const patients = await sql`
        SELECT * FROM clinic_patients
        WHERE client_id = ${clientId} AND provider_id = ${providerId} AND deleted_at IS NULL
        ORDER BY name ASC
      `;
      return Response.json({ client: rows[0], patients });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    console.error("[GET /api/providers/[id]/clinic/clients/[clientId]] Error:", error.message);
    return Response.json({ error: "Failed to load the client" }, { status: 500 });
  }
}

async function PATCH(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, clientId } = a;
    const body = await request.json().catch(() => ({}));

    try {
      // An edit changes the fields it names and NOTHING else: the stored row is read first and every field the body
      // left out is written back as it stands. Sending a field as null still clears it.
      const current = await sql`
        SELECT * FROM clinic_clients
        WHERE id = ${clientId} AND provider_id = ${providerId} AND deleted_at IS NULL
        LIMIT 1
      `;
      if (current.length === 0) return notFound();

      const { given, merged } = patchFields(current[0], body, CLIENT_PATCH_FIELDS);
      const { client, error, issues } = normalizeClient(merged);
      if (error) return Response.json({ error, code: error }, { status: 400 });
      const value = (field) => (given.includes(field) ? client[field] : current[0][field] ?? null);

      const rows = await sql`
        UPDATE clinic_clients SET
          name = ${value("name")},
          doc_type = ${value("doc_type")},
          doc_number = ${value("doc_number")},
          phone = ${value("phone")},
          email = ${value("email")},
          address = ${value("address")},
          notes = ${value("notes")},
          balance_note = ${value("balance_note")},
          updated_at = now()
        WHERE id = ${clientId} AND provider_id = ${providerId} AND deleted_at IS NULL
        RETURNING *
      `;
      if (rows.length === 0) return notFound();
      // Only what the caller sent can be complained about: a stored value this edit never touched is not their problem.
      return Response.json({ client: rows[0], issues: issues.filter((i) => given.includes(i.field)) });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    console.error("[PATCH /api/providers/[id]/clinic/clients/[clientId]] Error:", error.message);
    return Response.json({ error: "Failed to save the client" }, { status: 500 });
  }
}

async function DELETE(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, clientId } = a;

    try {
      const rows = await sql`
        UPDATE clinic_clients SET deleted_at = now(), updated_at = now()
        WHERE id = ${clientId} AND provider_id = ${providerId} AND deleted_at IS NULL
        RETURNING id
      `;
      if (rows.length === 0) return notFound();
      return Response.json({ deleted: true });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    console.error("[DELETE /api/providers/[id]/clinic/clients/[clientId]] Error:", error.message);
    return Response.json({ error: "Failed to remove the client" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedGET = withRequestContext(GET);
const wrappedPATCH = withRequestContext(PATCH);
const wrappedDELETE = withRequestContext(DELETE);
export { wrappedGET as GET, wrappedPATCH as PATCH, wrappedDELETE as DELETE };
