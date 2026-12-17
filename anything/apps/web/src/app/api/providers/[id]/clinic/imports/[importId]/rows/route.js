import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { clinicUnavailableResponse, isMissingClinicTable } from "@/app/api/utils/clinicFile";
import { optionsFor, whenOf } from "@/app/api/utils/clinicImportMatch";
import { clinicNow, loadClinic, writeImportRows } from "@/app/api/utils/clinicImportWrite";
import { rebuildRows } from "@/app/api/utils/clinicImportRun";

// The rows of an import that could not be saved, and the answer that saves one.
//
//   GET    ?doubts=1  the rows of a file not yet saved that have something to check, each with its own cells.
//   GET              the first 100 rows that could NOT be saved, each with why, and for a row that fits two
//                    ("which Coco?") the ones to choose from.
//   POST { row_id, patient_id | client_id | is_new: true }   a person says who it is, and the row is written.
//   POST { answers: [ …the same, one per row… ] }            every answer of a screenful, written in ONE transaction.
//   PATCH { row_id, raw: { "Fecha": "20/03/2024" } }         a cell corrected where the vet is reading it, before
//                                                           anything is saved. The row is read again from its own
//                                                           `raw`, so a typo is fixed here instead of in the file.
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

async function GET(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, importId } = a;
    const wantsDoubts = new URL(request.url).searchParams.get("doubts") === "1";
    try {
      // What the vet is reading before they say yes: the rows behind "6 cosas para revisar en 4 filas", with the cells
      // the file wrote, so the thing to check is in front of them and can be corrected without touching the file.
      if (wantsDoubts) {
        const doubted = await sql`
          SELECT id, row_number, raw, issues, status, count(*) OVER ()::int AS total
          FROM clinic_import_rows
          WHERE import_id = ${importId} AND provider_id = ${providerId} AND status IN ('flagged', 'empty')
          ORDER BY row_number LIMIT ${LIMIT}`;
        return Response.json({
          total: doubted[0]?.total ?? 0,
          rows: doubted.map(({ id, row_number, raw, issues, status }) => ({
            id,
            row: row_number,
            sheet: raw?.Hoja ?? null,
            empty: status === "empty",
            issues: (issues ?? []).map(({ code, field }) => ({ code, field: field ?? null })),
            cells: Object.fromEntries(
              Object.entries(raw ?? {})
                .filter(([header]) => header !== "Hoja")
                .map(([header, value]) => [header, value === null || value === undefined ? "" : String(value)]),
            ),
          })),
        });
      }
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


/** The cells of one row as the vet corrected them: headers of that file, short values, nothing else. */
function cleanCells(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out = {};
  for (const [header, cell] of Object.entries(value).slice(0, 60)) {
    if (typeof header !== "string" || header.length > 200 || header === "Hoja") return null;
    if (cell !== null && typeof cell !== "string" && typeof cell !== "number") return null;
    out[header] = cell === null ? "" : String(cell).slice(0, 2000);
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * A cell corrected on the screen where the vet is reading it: "fallecido 1/13/2023" that no month has, a name typed
 * into the wrong column. Fixing it in their own file and uploading it again is what we are trying to spare them.
 *
 * Only before anything of the file is saved. Afterwards the row is already in the clinic's records, and the records
 * are where it is corrected.
 */
async function PATCH(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, importId } = a;
    const body = await request.json().catch(() => ({}));
    const rowId = Number.isInteger(body.row_id) && body.row_id > 0 ? body.row_id : null;
    const cells = cleanCells(body.raw);
    if (!rowId || !cells) {
      return Response.json({ error: "cells_invalid", code: "cells_invalid" }, { status: 400 });
    }
    try {
      const found = await sql`
        SELECT status, mapping, counts FROM clinic_imports
        WHERE id = ${importId} AND provider_id = ${providerId} LIMIT 1`;
      if (found.length === 0) {
        return Response.json({ error: "import_not_found", code: "import_not_found" }, { status: 404 });
      }
      if (found[0].status !== "review") {
        return Response.json(
          { error: "This import has already been applied. Undo it first.", code: "import_committed" },
          { status: 409 },
        );
      }
      const changed = await sql`
        UPDATE clinic_import_rows SET raw = raw || (${JSON.stringify(cells)}::text)::jsonb, updated_at = now()
        WHERE id = ${rowId} AND import_id = ${importId} AND provider_id = ${providerId}
          AND status NOT IN ('imported', 'skipped')
        RETURNING id`;
      if (changed.length === 0) {
        return Response.json({ error: "row_not_found", code: "row_not_found" }, { status: 404 });
      }
      // The whole file is read again from what its lines said, exactly as a corrected column is: one cell can change
      // how many people the file brings, and the vet is about to approve that number.
      const now = await clinicNow(providerId);
      const summary = {
        ...(await rebuildRows(providerId, importId, found[0].mapping ?? {}, now)),
        skipped_sheets: found[0].counts?.skipped_sheets ?? [],
      };
      const updated = await sql`
        UPDATE clinic_imports SET counts = (${JSON.stringify(summary)}::text)::jsonb, updated_at = now()
        WHERE id = ${importId} AND provider_id = ${providerId}
        RETURNING *`;
      return Response.json({ import: updated[0], summary });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
    console.error("[PATCH /api/providers/[id]/clinic/imports/[importId]/rows] Error:", error.message);
    return Response.json({ error: "Failed to save the cell" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
const wrappedPATCH = withRequestContext(PATCH);
export { wrappedGET as GET, wrappedPOST as POST, wrappedPATCH as PATCH };
