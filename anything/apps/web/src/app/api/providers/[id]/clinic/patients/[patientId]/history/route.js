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
  patchFields,
} from "@/app/api/utils/clinicFile";
import { matchVaccine } from "@/lib/medical/taxonomy";

// Adding to one patient's history (migration 0210). One route for both kinds, because the panel writes them from the
// same screen and a consultation often carries the vaccine given at it:
//   POST { entry: "visit", ... }      a consultation: date, reason, exam, diagnosis, plan, notes, vet, weight
//   POST { entry: "treatment", kind: "vaccine" | "deworming" | "medication" | "other", ... }  with its next due date
//
// `entry` says which of the two it is; `kind` is the treatment's own kind, the column of the same name. They are
// separate fields on purpose: a single `kind` could not carry both.
//
// A treatment may name the visit it belongs to (visit_id), which must be a visit of the same patient.
//
// Correcting it, one entry at a time, { entry, id } saying which:
//   GET    ?entry=&id=                what the file said of an imported one: its cells as they came, never changed
//   PATCH  { entry, id, ...fields }   only the fields named. `patient_id` (or `new_patient: true`, another pet of the same
//                                     client) moves it: the answer to "which Coco?" was wrong.
//   DELETE { entry, id }              soft
// An owner who already has a copy keeps it as it was: the clinic corrects its own file, never somebody else's.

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

const VISIT_FIELDS = ["visit_date", "visit_type", "body_systems", "reason", "exam", "diagnosis", "plan", "notes", "internal_notes",
  "vet_name", "weight_kg"];
const TREATMENT_FIELDS = ["kind", "vaccine_key", "name", "given_on", "next_due_on", "lot", "notes", "internal_notes"];

/** One entry of this patient, locked; null when it is not there. */
async function entryOf({ providerId, patientId }, entry, id) {
  if (!Number.isInteger(id) || id <= 0) return null;
  const [row] = entry === "visit"
    ? await sql`
        SELECT *, visit_date::text AS visit_date FROM clinic_visits
        WHERE id = ${id} AND patient_id = ${patientId} AND provider_id = ${providerId} AND deleted_at IS NULL FOR UPDATE`
    : await sql`
        SELECT *, given_on::text AS given_on, next_due_on::text AS next_due_on FROM clinic_treatments
        WHERE id = ${id} AND patient_id = ${patientId} AND provider_id = ${providerId} AND deleted_at IS NULL FOR UPDATE`;
  return row ?? null;
}

const entryNotFound = () => Response.json({ error: "entry_not_found", code: "entry_not_found" }, { status: 404 });

/** The patient an entry moves to: one of this clinic's, or a new pet of the same client (which an undo takes with it). */
async function destination({ providerId, patientId, userId }, body, entry) {
  if (body.new_patient === true) {
    const [made] = await sql`
      INSERT INTO clinic_patients (provider_id, client_id, name, species, species_key, source, import_id, created_by_user_id)
      SELECT provider_id, client_id, name, species, species_key, ${entry.source}, ${entry.import_id}, ${userId} FROM clinic_patients
      WHERE id = ${patientId} AND provider_id = ${providerId} AND deleted_at IS NULL RETURNING id`;
    return made?.id ?? null;
  }
  const [found] = await sql`
    SELECT id FROM clinic_patients
    WHERE id = ${Number(body.patient_id) || 0} AND provider_id = ${providerId} AND deleted_at IS NULL`;
  return found?.id ?? null;
}

async function PATCH(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, patientId } = a;
    const body = await request.json().catch(() => ({}));
    const visit = body.entry === "visit";
    try {
      const current = await entryOf(a, body.entry, body.id);
      if (!current) return entryNotFound();

      if (body.new_patient === true || body.patient_id !== undefined) {
        const to = await destination(a, body, current);
        if (!to) return Response.json({ error: "patient_not_found", code: "patient_not_found" }, { status: 404 });
        if (visit) {
          await sql`UPDATE clinic_visits SET patient_id = ${to}, updated_at = now() WHERE id = ${current.id} AND provider_id = ${providerId}`;
          // What was given at that visit was given to the same animal.
          await sql`
            UPDATE clinic_treatments SET patient_id = ${to}, updated_at = now()
            WHERE visit_id = ${current.id} AND patient_id = ${patientId} AND provider_id = ${providerId}`;
        } else {
          await sql`
            UPDATE clinic_treatments SET patient_id = ${to}, visit_id = NULL, updated_at = now()
            WHERE id = ${current.id} AND provider_id = ${providerId}`;
        }
        return Response.json({ patient_id: to });
      }

      const { given, merged } = patchFields(current, body, visit ? VISIT_FIELDS : TREATMENT_FIELDS);
      if (visit) {
        const { visit: next, error, issues } = normalizeVisit(merged);
        if (error) return Response.json({ error, code: error }, { status: 400 });
        const [row] = await sql`
          UPDATE clinic_visits SET visit_date = ${next.visit_date}, visit_type = ${next.visit_type},
            body_systems = ${next.body_systems}, reason = ${next.reason}, exam = ${next.exam}, diagnosis = ${next.diagnosis},
            plan = ${next.plan}, notes = ${next.notes}, internal_notes = ${next.internal_notes}, vet_name = ${next.vet_name},
            weight_kg = ${next.weight_kg}, updated_at = now()
          WHERE id = ${current.id} AND provider_id = ${providerId} RETURNING *`;
        return Response.json({ visit: row, issues: issues.filter((issue) => given.includes(issue.field)) });
      }
      // The code goes with the name: another name is another vaccine, or the same one now spelt so that we know it.
      const renamed = merged.name !== current.name || merged.kind !== current.kind;
      if (renamed && !given.includes("vaccine_key")) {
        const [pet] = await sql`SELECT species_key FROM clinic_patients WHERE id = ${patientId} AND provider_id = ${providerId}`;
        merged.vaccine_key = merged.kind === "vaccine" ? matchVaccine(merged.name, pet?.species_key) : null;
      }
      const { treatment: next, error, issues } = normalizeTreatment(merged);
      if (error) return Response.json({ error, code: error }, { status: 400 });
      const [row] = await sql`
        UPDATE clinic_treatments SET kind = ${next.kind}, vaccine_key = ${next.vaccine_key}, name = ${next.name},
          given_on = ${next.given_on}, next_due_on = ${next.next_due_on}, lot = ${next.lot}, notes = ${next.notes},
          internal_notes = ${next.internal_notes}, updated_at = now()
        WHERE id = ${current.id} AND provider_id = ${providerId} RETURNING *`;
      return Response.json({ treatment: row, issues: issues.filter((issue) => given.includes(issue.field)) });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
    console.error("[PATCH /api/providers/[id]/clinic/patients/[patientId]/history] Error:", error.message);
    return Response.json({ error: "Failed to save the change" }, { status: 500 });
  }
}

async function DELETE(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const body = await request.json().catch(() => ({}));
    try {
      const current = await entryOf(a, body.entry, body.id);
      if (!current) return entryNotFound();
      if (body.entry === "visit") {
        await sql`UPDATE clinic_visits SET deleted_at = now(), updated_at = now() WHERE id = ${current.id} AND provider_id = ${a.providerId}`;
      } else {
        await sql`UPDATE clinic_treatments SET deleted_at = now(), updated_at = now() WHERE id = ${current.id} AND provider_id = ${a.providerId}`;
      }
      return Response.json({ deleted: true });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
    console.error("[DELETE /api/providers/[id]/clinic/patients/[patientId]/history] Error:", error.message);
    return Response.json({ error: "Failed to remove the entry" }, { status: 500 });
  }
}

async function GET(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { searchParams } = new URL(request.url);
    const id = Number(searchParams.get("id"));
    const visit = searchParams.get("entry") === "visit";
    try {
      if (!Number.isInteger(id) || id <= 0) return entryNotFound();
      const [row] = await sql`
        SELECT r.raw, r.row_number AS row, i.filename FROM clinic_import_rows r JOIN clinic_imports i ON i.id = r.import_id
        WHERE r.provider_id = ${a.providerId}
          AND CASE WHEN ${visit}::boolean THEN r.clinic_visit_id ELSE r.clinic_treatment_id END = ${id}
        ORDER BY r.id LIMIT 1`;
      return Response.json({ original: row ?? null });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
    console.error("[GET /api/providers/[id]/clinic/patients/[patientId]/history] Error:", error.message);
    return Response.json({ error: "Failed to load the entry" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedPOST = withRequestContext(POST);
const wrappedGET = withRequestContext(GET);
const wrappedPATCH = withRequestContext(PATCH);
const wrappedDELETE = withRequestContext(DELETE);
export { wrappedGET as GET, wrappedPOST as POST, wrappedPATCH as PATCH, wrappedDELETE as DELETE };
