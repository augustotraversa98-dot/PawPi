import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { clinicUnavailableResponse, isMissingClinicTable } from "@/app/api/utils/clinicFile";
import { optionsFor, whenOf } from "@/app/api/utils/clinicImportMatch";
import { clinicNow, loadClinic, writeImportRows } from "@/app/api/utils/clinicImportWrite";

// The rows of an import that could not be saved, and the answer that saves one.
//
//   GET    the first 100 of them, each with why, and for a row that fits two ("which Coco?") the ones to choose from.
//   POST { row_id, patient_id | client_id | is_new: true }   a person says who it is, and the row is written.
//   POST { answers: [ …the same, one per row… ] }            every answer of a screenful, written in ONE transaction.
//
// The importer never chooses between two animals: joining two histories is worse than asking. This is where it asks.
// It asks as little as it can: a namesake whose dates settle it (clinicImportMatch.onThatDay) never reaches here, and
// what does reach here is answered in one go, because a vet with forty doubts should press one button, not forty.

const LIMIT = 100;

/** How many answers one call may carry: a screenful is LIMIT rows, so answering all of them is one call. */
const MAX_ANSWERS = LIMIT;

/** One answer, as the screen sends it: which row, and who it is about. Anything else is not an answer. */
function answerOf(entry) {
  const id = (value) => (Number.isInteger(value) && value > 0 ? value : null);
  const rowId = id(entry?.row_id);
  const choice = { patient_id: id(entry?.patient_id), client_id: id(entry?.client_id), is_new: entry?.is_new === true };
  return rowId && Object.values(choice).some(Boolean) ? { rowId, choice } : null;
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
  await requireProviderRole(params.id, userId, ALL_PROVIDER_ROLES);
  const importId = Number(params.importId);
  if (!Number.isInteger(importId) || importId <= 0) {
    return { response: Response.json({ error: "import_invalid", code: "import_invalid" }, { status: 400 }) };
  }
  return { userId, providerId: Number(params.id), importId };
}

const withSpecies = (row) => row.parsed?.patient && { ...row.parsed.patient, species_key: row.proposed?.species_key ?? null };

async function GET(_request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, importId } = a;
    try {
      const rows = await sql`
        SELECT id, row_number, raw->>'Hoja' AS sheet, parsed, proposed, issues, count(*) OVER ()::int AS total
        FROM clinic_import_rows
        WHERE import_id = ${importId} AND provider_id = ${providerId} AND status = 'failed'
        ORDER BY row_number LIMIT ${LIMIT}`;
      const reasonOf = (row) => (row.issues ?? []).find((issue) => issue.field === "row")?.code ?? "row_failed";
      const options = new Map();
      if (rows.some((row) => ["two_patients_match", "two_clients_match"].includes(reasonOf(row)))) {
        const { index } = await loadClinic(providerId, importId);
        for (const row of rows) options.set(row.id, optionsFor(index, row.parsed?.client, withSpecies(row), whenOf(row.parsed)));
      }
      const all = [...options.values()];
      const patients = all.length === 0 ? [] : await sql`
        SELECT id, name, species_key, birth_date::text AS birth_date, deceased_on IS NOT NULL AS deceased
        FROM clinic_patients WHERE provider_id = ${providerId} AND id = ANY(${all.flatMap((o) => o.patients)}::int[])`;
      const clients = all.length === 0 ? [] : await sql`
        SELECT id, name, doc_number, phone, email
        FROM clinic_clients WHERE provider_id = ${providerId} AND id = ANY(${all.flatMap((o) => o.clients)}::int[])`;
      return Response.json({
        total: rows[0]?.total ?? 0,
        rows: rows.map(({ id, row_number, sheet, parsed, ...row }) => ({
          id,
          row: row_number,
          sheet,
          reason: reasonOf(row),
          client: parsed?.client?.name ?? null,
          patient: parsed?.patient?.name ?? null,
          date: parsed?.visit?.visit_date ?? parsed?.treatment?.given_on ?? parsed?.appointment?.date ?? null,
          what: parsed?.visit?.reason ?? parsed?.visit?.diagnosis ?? parsed?.treatment?.name ?? parsed?.appointment?.service ?? null,
          patients: patients.filter((p) => options.get(id)?.patients.includes(p.id)),
          clients: clients.filter((c) => options.get(id)?.clients.includes(c.id)),
        })),
      });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
    console.error("[GET /api/providers/[id]/clinic/imports/[importId]/rows] Error:", error.message);
    return Response.json({ error: "Failed to load the rows" }, { status: 500 });
  }
}

async function POST(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, importId, userId } = a;
    const body = await request.json().catch(() => ({}));
    // One row, or every row of the screen. Both end up as the same list, written in one transaction so that the vet
    // who answered forty doubts either has forty answers saved or none, and never half of them.
    const sent = Array.isArray(body.answers) ? body.answers.slice(0, MAX_ANSWERS) : [body];
    const answers = sent.map(answerOf).filter(Boolean);
    if (answers.length === 0) {
      return Response.json({ error: "choice_invalid", code: "choice_invalid" }, { status: 400 });
    }

    try {
      // The same locks as the commit: the import's row, then the clinic's.
      const found = await sql`
        SELECT status FROM clinic_imports WHERE id = ${importId} AND provider_id = ${providerId} FOR UPDATE`;
      if (found.length === 0) {
        return Response.json({ error: "import_not_found", code: "import_not_found" }, { status: 404 });
      }
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`clinic_import:${providerId}`}))`;
      const rows = found[0].status === "undone" ? [] : await sql`
        SELECT id, row_number, parsed, proposed, status FROM clinic_import_rows
        WHERE id = ANY(${answers.map((a) => a.rowId)}::int[])
          AND import_id = ${importId} AND provider_id = ${providerId} AND status = 'failed'`;
      if (rows.length === 0) {
        return Response.json({ error: "row_not_found", code: "row_not_found" }, { status: 404 });
      }
      const { timeZone, ...now } = await clinicNow(providerId);
      // In the order they were answered, so a row that creates the pet comes before the row that uses it.
      const inOrder = answers
        .map(({ rowId, choice }) => {
          const row = rows.find((one) => String(one.id) === String(rowId));
          return row && { ...row, choice };
        })
        .filter(Boolean);
      const { failed } = await writeImportRows({ providerId, importId, userId, rows: inOrder, now, timeZone });
      // One bad answer among many is not a reason to throw the other thirty-nine away: the row simply stays open.
      if (failed.length === inOrder.length) {
        return Response.json({ error: failed[0].reason, code: failed[0].reason }, { status: 409 });
      }
      await sql`
        UPDATE clinic_imports SET status = CASE WHEN status = 'failed' THEN 'committed' ELSE status END, updated_at = now()
        WHERE id = ${importId} AND provider_id = ${providerId}`;
      return Response.json({ ok: true, saved: inOrder.length - failed.length, left: failed.length });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
    console.error("[POST /api/providers/[id]/clinic/imports/[importId]/rows] Error:", error.message);
    return Response.json({ error: "Failed to save the row" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
export { wrappedGET as GET, wrappedPOST as POST };
