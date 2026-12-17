import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { clinicUnavailableResponse, isMissingClinicTable } from "@/app/api/utils/clinicFile";

// POST /api/providers/[id]/clinic/imports/[importId]/undo — take a whole import back out of the clinic file.
//
// A vet who imports 4,000 rows and then sees the columns were read wrongly must be able to say "not that" once,
// rather than delete 4,000 rows by hand. Everything this import wrote carries its id (0210 + 0212), so the undo is
// four statements and the file is exactly as it was.
//
// WHAT IT WILL NOT DO. A patient with history that did not come from this import is not removed, because the
// history rows cascade off the animal: undoing an import must never delete the visit a vet wrote afterwards. Nor is
// a patient that an owner has already CLAIMED: from that moment the animal and
// its history belong to a person with a PawPi account, and an undo in the clinic's panel cannot reach into someone's
// account. Those rows are kept and reported, and so is anything a vet has edited or added since (a visit written
// after the import does not carry its id, so it is never touched).
//
// Deletes here are HARD, not soft: this is "that import never happened". Soft-deleting would leave the file looking
// clean while a re-import duplicated every row.
//
// What stays is told in counts.kept by its reason: `claimed`, history `added` by hand, or history from other `files`.
// Undoing again finishes the job when that reason is gone.
const NAMED = 50; // animals named for each reason; the count is always of all of them

function keptByReason(rows) {
  const groups = [];
  for (const [why, mine] of [
    ["claimed", (one) => one.claimed],
    ["added", (one) => !one.claimed && one.added],
    ["files", (one) => !one.claimed && !one.added],
  ]) {
    const list = rows.filter(mine);
    if (list.length === 0) continue;
    groups.push({
      why,
      count: list.length,
      files: why === "files" ? [...new Set(list.flatMap((one) => one.files))].sort() : [],
      pets: list.slice(0, NAMED).map(({ id, name, client }) => ({ id, name, client })),
    });
  }
  return { total: rows.length, groups };
}

async function authorize(params) {
  const session = await auth();
  if (!session?.user?.id) {
    return { response: Response.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const userId = await resolveUserId(session.user.id);
  if (userId === null) {
    return { response: Response.json({ error: "User profile not found" }, { status: 404 }) };
  }
  // Undoing an import removes rows: owner or admin, not every staff member.
  await requireProviderRole(params.id, userId);
  const importId = Number(params.importId);
  if (!Number.isInteger(importId) || importId <= 0) {
    return { response: Response.json({ error: "import_invalid", code: "import_invalid" }, { status: 400 }) };
  }
  return { userId, providerId: params.id, importId };
}

async function POST(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, importId, userId } = a;

    try {
      const found = await sql`
        -- Locked: a batch still being saved ends first, and the next one finds the import undone and stops.
        SELECT * FROM clinic_imports WHERE id = ${importId} AND provider_id = ${providerId} FOR UPDATE
      `;
      if (found.length === 0) {
        return Response.json({ error: "import_not_found", code: "import_not_found" }, { status: 404 });
      }
      // Done again on purpose: what was kept the first time goes once its reason is gone.
      // A claimed patient belongs to its owner now; it and its history stay, and so does its client.
      const claimed = await sql`
        SELECT id, name FROM clinic_patients
        WHERE provider_id = ${providerId} AND import_id = ${importId} AND claimed_at IS NOT NULL
      `;

      // AND a patient the clinic has gone on working on. clinic_visits.patient_id and clinic_treatments.patient_id
      // are ON DELETE CASCADE, so hard-deleting the animal would take a visit the vet typed last week with it —
      // the import's id is on the rows the import wrote, not on the animal's whole history. An animal with any
      // history that did not come from this import is kept and reported, exactly like a claimed one.
      const busy = await sql`
        SELECT p.id, p.name FROM clinic_patients p
        WHERE p.provider_id = ${providerId} AND p.import_id = ${importId} AND p.claimed_at IS NULL
          AND (
            EXISTS (
              SELECT 1 FROM clinic_visits v
              WHERE v.patient_id = p.id AND v.deleted_at IS NULL AND (v.import_id IS DISTINCT FROM ${importId})
            )
            OR EXISTS (
              SELECT 1 FROM clinic_treatments t
              WHERE t.patient_id = p.id AND t.deleted_at IS NULL AND (t.import_id IS DISTINCT FROM ${importId})
            )
            OR EXISTS (
              SELECT 1 FROM clinic_appointments a
              WHERE a.patient_id = p.id AND a.deleted_at IS NULL AND (a.import_id IS DISTINCT FROM ${importId})
            )
          )
      `;
      const kept = keptByReason(await sql`
        SELECT p.id, p.name, c.name AS client, p.claimed_at IS NOT NULL AS claimed,
          coalesce(array_agg(DISTINCT i.filename) FILTER (WHERE i.id IS NOT NULL), '{}') AS files,
          coalesce(bool_or(h.patient_id IS NOT NULL AND i.id IS NULL), false) AS added
        FROM clinic_patients p
        LEFT JOIN clinic_clients c ON c.id = p.client_id
        LEFT JOIN (
          SELECT patient_id, import_id FROM clinic_visits WHERE deleted_at IS NULL
          UNION SELECT patient_id, import_id FROM clinic_treatments WHERE deleted_at IS NULL
          UNION SELECT patient_id, import_id FROM clinic_appointments WHERE deleted_at IS NULL
        ) h ON h.patient_id = p.id AND h.import_id IS DISTINCT FROM ${importId}
        LEFT JOIN clinic_imports i ON i.id = h.import_id
        WHERE p.id = ANY(${[...claimed, ...busy].map((one) => one.id)}::int[]) AND p.deleted_at IS NULL
        GROUP BY p.id, p.name, c.name, p.claimed_at ORDER BY p.name, p.id`);
      const keptPatientIds = [...claimed.map((p) => p.id), ...busy.map((p) => p.id)];

      // The bookings this file brought, with the calendar entries made for them: they leave the calendar as well.
      const appointments = await sql`
        DELETE FROM clinic_appointments WHERE provider_id = ${providerId} AND import_id = ${importId}
        RETURNING id, calendar_entry_id
      `;
      await sql`
        UPDATE provider_calendar_entries SET deleted_at = now(), updated_at = now()
        WHERE provider_id = ${providerId} AND deleted_at IS NULL
          AND id = ANY(${appointments.map((a) => a.calendar_entry_id).filter(Boolean)}::int[])
      `;
      // A kept patient keeps what it has; only a claimed or busy one can still hold alerts of this import.
      await sql`
        DELETE FROM clinic_patient_alerts
        WHERE provider_id = ${providerId} AND import_id = ${importId} AND patient_id <> ALL (${keptPatientIds}::int[])
      `;

      const treatments = keptPatientIds.length
        ? await sql`
            DELETE FROM clinic_treatments
            WHERE provider_id = ${providerId} AND import_id = ${importId}
              AND patient_id <> ALL (${keptPatientIds})
            RETURNING id
          `
        : await sql`
            DELETE FROM clinic_treatments
            WHERE provider_id = ${providerId} AND import_id = ${importId}
            RETURNING id
          `;

      const visits = keptPatientIds.length
        ? await sql`
            DELETE FROM clinic_visits
            WHERE provider_id = ${providerId} AND import_id = ${importId}
              AND patient_id <> ALL (${keptPatientIds})
            RETURNING id
          `
        : await sql`
            DELETE FROM clinic_visits
            WHERE provider_id = ${providerId} AND import_id = ${importId}
            RETURNING id
          `;

      const patients = keptPatientIds.length
        ? await sql`
            DELETE FROM clinic_patients
            WHERE provider_id = ${providerId} AND import_id = ${importId} AND claimed_at IS NULL
              AND id <> ALL (${keptPatientIds})
            RETURNING id
          `
        : await sql`
            DELETE FROM clinic_patients
            WHERE provider_id = ${providerId} AND import_id = ${importId} AND claimed_at IS NULL
            RETURNING id
          `;

      // A client is only removed once nothing of theirs is left: a patient of theirs that was claimed, or one a vet
      // added by hand since, keeps the person.
      const clients = await sql`
        DELETE FROM clinic_clients c
        WHERE c.provider_id = ${providerId} AND c.import_id = ${importId}
          AND NOT EXISTS (
            SELECT 1 FROM clinic_patients p WHERE p.client_id = c.id AND p.deleted_at IS NULL
          )
          AND NOT EXISTS (
            SELECT 1 FROM clinic_appointments a WHERE a.client_id = c.id AND a.deleted_at IS NULL
          )
        RETURNING c.id
      `;

      await sql`
        UPDATE clinic_import_rows SET
          status = 'ready',
          clinic_client_id = NULL, clinic_patient_id = NULL, clinic_visit_id = NULL, clinic_treatment_id = NULL,
          clinic_appointment_id = NULL,
          updated_at = now()
        WHERE import_id = ${importId} AND provider_id = ${providerId} AND status = 'imported'
      `;

      const removed = {
        clients: clients.length,
        patients: patients.length,
        visits: visits.length,
        treatments: treatments.length,
        appointments: appointments.length,
      };
      const updated = await sql`
        UPDATE clinic_imports SET
          status = 'undone',
          counts = counts || (${JSON.stringify({ removed, kept })}::text)::jsonb,
          undone_at = now(),
          error = NULL,
          updated_at = now()
        WHERE id = ${importId} AND provider_id = ${providerId}
        RETURNING *
      `;

      return Response.json({
        import: updated[0],
        removed,
        kept,
        undone_by_user_id: userId,
      });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
    console.error("[POST /api/providers/[id]/clinic/imports/[importId]/undo] Error:", error.message);
    return Response.json({ error: "Failed to undo the import" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedPOST = withRequestContext(POST);
export { wrappedPOST as POST };
