import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { clinicUnavailableResponse, isMissingClinicTable } from "@/app/api/utils/clinicFile";
import { detectImportKind } from "@/app/api/utils/clinicImportParse";
import { importRank, isStalled, startsWork } from "@/app/api/utils/clinicImportRun";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";

// The vet import (migration 0212).
//   GET  — this clinic's imports, newest first: the ones being read, the ones waiting for a yes, and the ones saved.
//   POST { key, filename } — read a file the clinic already uploaded to its own private storage
//     (providers/<id>/imports/…, see utils/mediaAccess). Answers 202 at once; utils/clinicImportRun.js does the reading,
//     whether or not the browser is still there. READING WRITES NOTHING INTO THE CLINIC FILE: the vet reviews and commits.
//
// The file itself stays where it is, forever, so a vet can check any imported line against their own source.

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
  return { userId, providerId: params.id };
}

async function GET(_request, { params, after }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    try {
      const rows = await sql`
        SELECT id, filename, kind, status, mapping, unmapped, counts, row_count, error, created_at, updated_at, parsed_at,
          committed_at, undone_at,
          (SELECT count(*)::int FROM clinic_import_rows r
           WHERE r.import_id = clinic_imports.id AND r.status = 'failed') AS left_out
        FROM clinic_imports
        WHERE provider_id = ${a.providerId}
          -- One that was undone stays in view while something of it is still here, to finish it.
          AND (status <> 'undone' OR (counts->'kept'->>'total')::int > 0)
        ORDER BY created_at DESC, id DESC
        LIMIT 100
      `;
      if (rows.some(isStalled)) after.work = [a.providerId, a.userId];
      return Response.json({ imports: rows.map((one) => ({ ...one, rank: importRank(one.mapping) })), available: true });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
    console.error("[GET /api/providers/[id]/clinic/imports] Error:", error.message);
    return Response.json({ error: "Failed to load the imports" }, { status: 500 });
  }
}

async function POST(request, { params, after }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, userId } = a;

    // Reading a file parses it and writes thousands of rows: the most expensive thing a business can ask for, and the
    // thing to cap so one account cannot feed us the same unpacking file over and over.
    const limited = await enforceRateLimit("clinic_import_create", request, { userId });
    if (limited) return limited;

    const body = await request.json().catch(() => ({}));
    const key = typeof body.key === "string" ? body.key.slice(0, 300) : "";
    const filename = typeof body.filename === "string" ? body.filename.trim().slice(0, 255) : "";
    if (!key || !filename) {
      return Response.json({ error: "key_and_filename_required", code: "key_and_filename_required" }, { status: 400 });
    }
    const kind = detectImportKind({ filename });
    try {
      const [created] = await sql`
        INSERT INTO clinic_imports (provider_id, filename, storage_key, kind, status, created_by_user_id)
        VALUES (${providerId}, ${filename}, ${key}, ${kind === "unknown" ? "csv" : kind}, 'parsing', ${userId})
        RETURNING id, filename, status
      `;
      after.work = [providerId, userId];
      return Response.json({ import: created }, { status: 202 });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
    console.error("[POST /api/providers/[id]/clinic/imports] Error:", error.message);
    return Response.json({ error: "Failed to read the file" }, { status: 500 });
  }
}

const startsGET = startsWork(GET);
const startsPOST = startsWork(POST);
export { startsGET as GET, startsPOST as POST };
