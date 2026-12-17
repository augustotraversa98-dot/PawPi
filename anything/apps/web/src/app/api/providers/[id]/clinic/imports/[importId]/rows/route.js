import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { clinicUnavailableResponse, isMissingClinicTable } from "@/app/api/utils/clinicFile";
import { eventDay, optionsFor } from "@/app/api/utils/clinicImportMatch";
import { groupDoubts } from "@/app/api/utils/clinicImportFixes";
import { addTotals, readAgain } from "@/app/api/utils/clinicImportRun";
import { clinicNow, loadClinic, writeImportRows } from "@/app/api/utils/clinicImportWrite";

// The rows of an import that need a person.
//
// Before it is saved, the ones we doubted:
//   GET ?doubt=<issue code>   those rows, joined when one answer settles several, with the cells to correct and, when
//                             there is one clear answer, the word we propose.
//   PATCH { fixes: [{ ids, cells: { header: value } }] } or { accept: <issue code> }   correct them, or take every proposal.
// After it is saved, the ones that were left out:
//   GET    the first 100, each with why, and for a row that fits two ("which Coco?") the ones to choose from.
//   POST { answers: [{ row_id, patient_id | client_id | is_new: true }] }   a person says who each is, and it is written.
//
// The importer never chooses between two animals: joining two histories is worse than asking. This is where it asks.

const LIMIT = 100;
const MAX_ANSWERS = 200;

/** The doubts of one kind in an import under review. */
async function doubtsOf({ providerId, record, code }) {
  const rows = await sql`
    SELECT id, row_number, raw, parsed, issues, raw->>'Hoja' AS sheet, proposed->'fixes' AS fixes,
      proposed->>'vaccine_key_suggested' AS suggested_vaccine,
      parsed->'client'->>'name' AS client, parsed->'patient'->>'name' AS patient
    FROM clinic_import_rows
    WHERE import_id = ${record.id} AND provider_id = ${providerId} AND issues @> ${JSON.stringify([{ code }])}::text::jsonb
    ORDER BY row_number`;
  const all = code !== "text_damaged" || rows.length === 0 ? [] : await sql`
    SELECT raw FROM clinic_import_rows WHERE import_id = ${record.id} AND provider_id = ${providerId}`;
  return groupDoubts(code, rows, record.mapping ?? {}, () => all.flatMap(({ raw }) => Object.values(raw ?? {})));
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
    const code = new URL(request.url).searchParams.get("doubt");
    try {
      if (code) {
        const [record] = await sql`
          SELECT id, mapping FROM clinic_imports WHERE id = ${importId} AND provider_id = ${providerId} AND status = 'review'`;
        const groups = record ? await doubtsOf({ providerId, record, code: code.slice(0, 40) }) : [];
        return Response.json({
          total: groups.length,
          suggested: groups.filter((group) => group.suggestion).length,
          groups: groups.slice(0, LIMIT),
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
        for (const row of rows) options.set(row.id, optionsFor(index, row.parsed?.client, withSpecies(row), eventDay(row.parsed)));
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
          date: eventDay(parsed),
          likely: options.get(id)?.likely ?? null,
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
    const id = (value) => (Number.isInteger(value) && value > 0 ? value : null);
    const answers = new Map(
      (Array.isArray(body.answers) ? body.answers.slice(0, MAX_ANSWERS) : []).map((one) => [
        id(one?.row_id),
        { patient_id: id(one?.patient_id), client_id: id(one?.client_id), is_new: one?.is_new === true },
      ]),
    );
    if (answers.size === 0 || [...answers].some(([rowId, choice]) => !rowId || !Object.values(choice).some(Boolean))) {
      return Response.json({ error: "choice_invalid", code: "choice_invalid" }, { status: 400 });
    }
    try {
      // The same locks as the commit: the import's row, then the clinic's.
      const found = await sql`
        SELECT status, counts FROM clinic_imports WHERE id = ${importId} AND provider_id = ${providerId} FOR UPDATE`;
      if (found.length === 0) {
        return Response.json({ error: "import_not_found", code: "import_not_found" }, { status: 404 });
      }
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`clinic_import:${providerId}`}))`;
      const rows = found[0].status === "undone" ? [] : await sql`
        SELECT id, row_number, parsed, proposed, status FROM clinic_import_rows
        WHERE id = ANY(${[...answers.keys()]}::int[]) AND import_id = ${importId} AND provider_id = ${providerId}
          AND status = 'failed'
        ORDER BY row_number`;
      if (rows.length === 0) {
        return Response.json({ error: "row_not_found", code: "row_not_found" }, { status: 404 });
      }
      const { timeZone, ...now } = await clinicNow(providerId);
      const { written, reused, failed } = await writeImportRows({
        providerId, importId, userId, now, timeZone,
        rows: rows.map((row) => ({ ...row, choice: answers.get(row.id) })),
      });
      if (failed.length === rows.length) {
        return Response.json({ error: failed[0].reason, code: failed[0].reason }, { status: 409 });
      }
      await sql`
        UPDATE clinic_imports SET status = CASE WHEN status = 'failed' THEN 'committed' ELSE status END, updated_at = now(),
          counts = counts || (${JSON.stringify(addTotals(found[0].counts, { written, reused }))}::text)::jsonb
        WHERE id = ${importId} AND provider_id = ${providerId}`;
      return Response.json({ saved: rows.length - failed.length, failed });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
    console.error("[POST /api/providers/[id]/clinic/imports/[importId]/rows] Error:", error.message);
    return Response.json({ error: "Failed to save the rows" }, { status: 500 });
  }
}

/** row id -> { header: value } out of what the panel sent. Only columns the file has; null when it is not readable. */
function cleanFixes(list, mapping) {
  const fixes = new Map();
  for (const { ids, cells } of Array.isArray(list) ? list.slice(0, 500) : []) {
    const entries = Object.entries(cells ?? {}).filter(([header]) => Object.hasOwn(mapping, header));
    if (!Array.isArray(ids) || entries.length === 0 || entries.some(([, value]) => typeof value !== "string")) return null;
    for (const rowId of ids) {
      fixes.set(rowId, { ...fixes.get(rowId), ...Object.fromEntries(entries.map(([header, value]) => [header, value.slice(0, 20000)])) });
    }
  }
  return fixes.size > 0 ? fixes : null;
}

/** Every answer we propose for one kind of doubt, as corrections. */
async function proposals({ providerId, record, code }) {
  const fixes = new Map();
  for (const { ids, cells, suggestion } of await doubtsOf({ providerId, record, code })) {
    if (suggestion && cells.length > 0) {
      for (const rowId of ids) fixes.set(rowId, { ...fixes.get(rowId), [cells[0].header]: suggestion });
    }
  }
  return fixes.size > 0 ? fixes : null;
}

async function PATCH(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, importId } = a;
    const body = await request.json().catch(() => ({}));
    try {
      const [record] = await sql`
        SELECT * FROM clinic_imports WHERE id = ${importId} AND provider_id = ${providerId} FOR UPDATE`;
      if (record?.status !== "review") {
        return Response.json({ error: "import_not_in_review", code: "import_not_in_review" }, { status: 409 });
      }
      const fixes = typeof body.accept === "string"
        ? await proposals({ providerId, record, code: body.accept.slice(0, 40) })
        : cleanFixes(body.fixes, record.mapping ?? {});
      if (!fixes) return Response.json({ error: "fixes_invalid", code: "fixes_invalid" }, { status: 400 });
      return Response.json({ import: await readAgain({ providerId, record, fixes }) });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
    console.error("[PATCH /api/providers/[id]/clinic/imports/[importId]/rows] Error:", error.message);
    return Response.json({ error: "Failed to save the corrections" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
const wrappedPATCH = withRequestContext(PATCH);
export { wrappedGET as GET, wrappedPOST as POST, wrappedPATCH as PATCH };
