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
//   PATCH { entry, id, ... }          a correction to a row that is already there, of either kind. Only the fields
//                                      the call names change; the rest of the record is left exactly as it was.
//
// A treatment may name the visit it belongs to (visit_id), which must be a visit of the same patient.
// Rows are corrected, never removed: a wrong row still goes out with the import undo, and a record an owner may
// later hold is not something a vet can make disappear.
//
// A row that came from a file can be corrected like any other. What the file itself said is not lost by that: it
// stays in the import's own `clinic_import_rows.raw`, which is kept for as long as the import is.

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


/** The fields of a history row this call is allowed to change, and only those the body actually names. */
const VISIT_FIELDS = ["visit_date", "visit_type", "body_systems", "reason", "exam", "diagnosis", "plan", "notes", "internal_notes", "vet_name", "weight_kg"];
const TREATMENT_FIELDS = ["kind", "vaccine_key", "name", "given_on", "next_due_on", "lot", "notes", "internal_notes"];

const asGiven = (row, field) => {
  const value = row[field];
  // Dates come back from the database as Date; the normalisers read what the panel sends, which is "2024-03-20".
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return value;
};

/** What the record says now, with the call's own fields on top: an edit that names one field keeps the other ten. */
const merged = (row, body, fields) => {
  const out = {};
  for (const field of fields) out[field] = Object.hasOwn(body, field) ? body[field] : asGiven(row, field);
  return out;
};

async function PATCH(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, patientId } = a;
    const body = await request.json().catch(() => ({}));
    const entry = body.entry === "treatment" ? "treatment" : body.entry === "visit" ? "visit" : null;
    const id = Number.isInteger(body.id) && body.id > 0 ? body.id : null;
    if (!entry || !id) {
      return Response.json({ error: "entry_invalid", code: "entry_invalid" }, { status: 400 });
    }
    try {
      if (entry === "visit") {
        const found = await sql`
          SELECT * FROM clinic_visits
          WHERE id = ${id} AND patient_id = ${patientId} AND provider_id = ${providerId} AND deleted_at IS NULL
          LIMIT 1`;
        if (found.length === 0) {
          return Response.json({ error: "visit_not_found", code: "visit_not_found" }, { status: 404 });
        }
        const { visit, error, issues } = normalizeVisit(merged(found[0], body, VISIT_FIELDS));
        if (error) return Response.json({ error, code: error }, { status: 400 });
        const rows = await sql`
          UPDATE clinic_visits SET
            visit_date = ${visit.visit_date}, visit_type = ${visit.visit_type}, body_systems = ${visit.body_systems},
            reason = ${visit.reason}, exam = ${visit.exam}, diagnosis = ${visit.diagnosis}, plan = ${visit.plan},
            notes = ${visit.notes}, internal_notes = ${visit.internal_notes}, vet_name = ${visit.vet_name},
            weight_kg = ${visit.weight_kg}, updated_at = now()
          WHERE id = ${id} AND patient_id = ${patientId} AND provider_id = ${providerId} AND deleted_at IS NULL
          RETURNING *`;
        return Response.json({ visit: rows[0], issues });
      }

      const found = await sql`
        SELECT * FROM clinic_treatments
        WHERE id = ${id} AND patient_id = ${patientId} AND provider_id = ${providerId} AND deleted_at IS NULL
        LIMIT 1`;
      if (found.length === 0) {
        return Response.json({ error: "treatment_not_found", code: "treatment_not_found" }, { status: 404 });
      }
      const { treatment, error, issues } = normalizeTreatment(merged(found[0], body, TREATMENT_FIELDS));
      if (error) return Response.json({ error, code: error }, { status: 400 });
      const rows = await sql`
        UPDATE clinic_treatments SET
          kind = ${treatment.kind}, vaccine_key = ${treatment.vaccine_key}, name = ${treatment.name},
          given_on = ${treatment.given_on}, next_due_on = ${treatment.next_due_on}, lot = ${treatment.lot},
          notes = ${treatment.notes}, internal_notes = ${treatment.internal_notes}, updated_at = now()
        WHERE id = ${id} AND patient_id = ${patientId} AND provider_id = ${providerId} AND deleted_at IS NULL
        RETURNING *`;
      return Response.json({ treatment: rows[0], issues });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    console.error("[PATCH /api/providers/[id]/clinic/patients/[patientId]/history] Error:", error.message);
    return Response.json({ error: "Failed to save the change" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedPOST = withRequestContext(POST);
const wrappedPATCH = withRequestContext(PATCH);
export { wrappedPOST as POST, wrappedPATCH as PATCH };
