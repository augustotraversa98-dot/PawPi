import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import {
  clinicUnavailableResponse,
  isMissingClinicTable,
  normalizeTreatment,
  normalizeVisit,
} from "@/app/api/utils/clinicFile";

// Adding to one patient's history (migration 0210). One route for both kinds, because the panel writes them from the
// same screen and a consultation often carries the vaccine given at it:
//   POST { entry: "visit", ... }      a consultation: date, reason, exam, diagnosis, plan, notes, vet, weight
//   POST { entry: "treatment", kind: "vaccine" | "deworming" | "medication" | "other", ... }  with its next due date
//
// `entry` says which of the two it is; `kind` is the treatment's own kind, the column of the same name. They are
// separate fields on purpose: a single `kind` could not carry both.
//
// A treatment may name the visit it belongs to (visit_id), which must be a visit of the same patient.
// Editing and removing history rows is not here yet: the import and the panel only add, and a wrong row is removed
// with the import undo. That keeps a vet from quietly rewriting a record that an owner may later hold.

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

async function POST(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, patientId, userId } = a;
    const body = await request.json().catch(() => ({}));
    const entry = body.entry === "treatment" ? "treatment" : body.entry === "visit" ? "visit" : null;
    if (!entry) {
      return Response.json({ error: "entry_invalid", code: "entry_invalid" }, { status: 400 });
    }

    try {
      // The patient must be this clinic's and still live.
      const patient = await sql`
        SELECT id FROM clinic_patients
        WHERE id = ${patientId} AND provider_id = ${providerId} AND deleted_at IS NULL
        LIMIT 1
      `;
      if (patient.length === 0) {
        return Response.json({ error: "patient_not_found", code: "patient_not_found" }, { status: 404 });
      }

      if (entry === "visit") {
        const { visit, error, issues } = normalizeVisit(body);
        if (error) return Response.json({ error, code: error }, { status: 400 });
        const rows = await sql`
          INSERT INTO clinic_visits (
            provider_id, patient_id, visit_date, visit_type, body_systems, reason, exam, diagnosis, plan, notes, internal_notes,
            vet_name, weight_kg, source, created_by_user_id
          ) VALUES (
            ${providerId}, ${patientId}, ${visit.visit_date}, ${visit.visit_type}, ${visit.body_systems},
            ${visit.reason}, ${visit.exam}, ${visit.diagnosis},
            ${visit.plan}, ${visit.notes}, ${visit.internal_notes}, ${visit.vet_name}, ${visit.weight_kg}, 'manual', ${userId}
          )
          RETURNING *
        `;
        return Response.json({ visit: rows[0], issues }, { status: 201 });
      }

      const { treatment, error, issues } = normalizeTreatment(body);
      if (error) return Response.json({ error, code: error }, { status: 400 });

      let visitId = null;
      if (body.visit_id !== null && body.visit_id !== undefined && body.visit_id !== "") {
        const n = Number(body.visit_id);
        if (!Number.isInteger(n) || n <= 0) {
          return Response.json({ error: "visit_invalid", code: "visit_invalid" }, { status: 400 });
        }
        const visitRows = await sql`
          SELECT id FROM clinic_visits
          WHERE id = ${n} AND patient_id = ${patientId} AND provider_id = ${providerId} AND deleted_at IS NULL
          LIMIT 1
        `;
        if (visitRows.length === 0) {
          return Response.json({ error: "visit_invalid", code: "visit_invalid" }, { status: 400 });
        }
        visitId = n;
      }

      const rows = await sql`
        INSERT INTO clinic_treatments (
          provider_id, patient_id, visit_id, kind, vaccine_key, name, given_on, next_due_on, lot, notes, internal_notes,
          source, created_by_user_id
        ) VALUES (
          ${providerId}, ${patientId}, ${visitId}, ${treatment.kind}, ${treatment.vaccine_key}, ${treatment.name},
          ${treatment.given_on},
          ${treatment.next_due_on}, ${treatment.lot}, ${treatment.notes}, ${treatment.internal_notes}, 'manual', ${userId}
        )
        RETURNING *
      `;
      return Response.json({ treatment: rows[0], issues }, { status: 201 });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    console.error("[POST /api/providers/[id]/clinic/patients/[patientId]/history] Error:", error.message);
    return Response.json({ error: "Failed to add to the history" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedPOST = withRequestContext(POST);
export { wrappedPOST as POST };
