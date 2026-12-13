import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import {
  clinicUnavailableResponse,
  isMissingClinicTable,
  normalizePatient,
  patchFields,
  PATIENT_PATCH_FIELDS,
} from "@/app/api/utils/clinicFile";

// One patient of the clinic file, with its whole history (migration 0210):
//   GET     patient + client + visits (newest first) + treatments
//   PATCH   edit the patient
//   DELETE  soft-delete. Visits and treatments stay attached, so the history survives a mis-tap.
//
// `internal_notes` is returned here because the reader is the clinic's own staff. The claim flow (later) is what
// decides whether it travels to the owner, and by default it does not.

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
  const patientId = Number(params.patientId);
  if (!Number.isInteger(patientId) || patientId <= 0) {
    return { response: Response.json({ error: "patient_invalid", code: "patient_invalid" }, { status: 400 }) };
  }
  return { userId, providerId: params.id, patientId };
}

const notFound = () =>
  Response.json({ error: "patient_not_found", code: "patient_not_found" }, { status: 404 });

async function GET(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, patientId } = a;

    try {
      const rows = await sql`
        SELECT p.*, c.name AS client_name, c.phone AS client_phone, c.email AS client_email
        FROM clinic_patients p
        LEFT JOIN clinic_clients c ON c.id = p.client_id AND c.deleted_at IS NULL
        WHERE p.id = ${patientId} AND p.provider_id = ${providerId} AND p.deleted_at IS NULL
        LIMIT 1
      `;
      if (rows.length === 0) return notFound();

      const visits = await sql`
        SELECT * FROM clinic_visits
        WHERE patient_id = ${patientId} AND provider_id = ${providerId} AND deleted_at IS NULL
        ORDER BY visit_date DESC, id DESC
      `;
      const treatments = await sql`
        SELECT * FROM clinic_treatments
        WHERE patient_id = ${patientId} AND provider_id = ${providerId} AND deleted_at IS NULL
        ORDER BY coalesce(given_on, next_due_on) DESC NULLS LAST, id DESC
      `;
      return Response.json({ patient: rows[0], visits, treatments });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    console.error("[GET /api/providers/[id]/clinic/patients/[patientId]] Error:", error.message);
    return Response.json({ error: "Failed to load the patient" }, { status: 500 });
  }
}

async function PATCH(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, patientId } = a;
    const body = await request.json().catch(() => ({}));

    try {
      // An edit changes the fields it names and NOTHING else (see the client route): the stored row is read first and
      // every field the body left out is written back as it stands. Sending a field as null still clears it.
      const current = await sql`
        SELECT * FROM clinic_patients
        WHERE id = ${patientId} AND provider_id = ${providerId} AND deleted_at IS NULL
        LIMIT 1
      `;
      if (current.length === 0) return notFound();

      const { given, merged } = patchFields(current[0], body, PATIENT_PATCH_FIELDS);
      const { patient, error, issues } = normalizePatient(merged);
      if (error) return Response.json({ error, code: error }, { status: 400 });
      const value = (field) => (given.includes(field) ? patient[field] : current[0][field] ?? null);

      const rows = await sql`
        UPDATE clinic_patients SET
          name = ${value("name")},
          species = ${value("species")},
          species_key = ${value("species_key")},
          breed = ${value("breed")},
          sex = ${value("sex")},
          birth_date = ${value("birth_date")},
          weight_kg = ${value("weight_kg")},
          colour = ${value("colour")},
          microchip_id = ${value("microchip_id")},
          neutered = ${value("neutered")},
          deceased_on = ${value("deceased_on")},
          notes = ${value("notes")},
          internal_notes = ${value("internal_notes")},
          updated_at = now()
        WHERE id = ${patientId} AND provider_id = ${providerId} AND deleted_at IS NULL
        RETURNING *
      `;
      if (rows.length === 0) return notFound();
      return Response.json({ patient: rows[0], issues: issues.filter((i) => given.includes(i.field)) });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    console.error("[PATCH /api/providers/[id]/clinic/patients/[patientId]] Error:", error.message);
    return Response.json({ error: "Failed to save the patient" }, { status: 500 });
  }
}

async function DELETE(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, patientId } = a;

    try {
      const rows = await sql`
        UPDATE clinic_patients SET deleted_at = now(), updated_at = now()
        WHERE id = ${patientId} AND provider_id = ${providerId} AND deleted_at IS NULL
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
    console.error("[DELETE /api/providers/[id]/clinic/patients/[patientId]] Error:", error.message);
    return Response.json({ error: "Failed to remove the patient" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedGET = withRequestContext(GET);
const wrappedPATCH = withRequestContext(PATCH);
const wrappedDELETE = withRequestContext(DELETE);
export { wrappedGET as GET, wrappedPATCH as PATCH, wrappedDELETE as DELETE };
