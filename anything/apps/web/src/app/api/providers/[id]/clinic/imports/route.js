import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { clinicUnavailableResponse, isMissingClinicTable } from "@/app/api/utils/clinicFile";
import { buildDraft, guessMapping, mappedShape, summarize } from "@/app/api/utils/clinicImportMapping";
import { parseImportFile, readImportBytes } from "@/app/api/utils/clinicImportParse";

// The vet import (migration 0212).
//   GET  — this clinic's imports, newest first
//   POST { key, filename, mimeType } — read a file the clinic already uploaded to its own private storage
//     (providers/<id>/imports/…, see utils/mediaAccess), work out what each column is, and store one row per line
//     with what it said, what we read and what we could not. WRITES NOTHING INTO THE CLINIC FILE: the vet reviews
//     and then commits. Answers 201 { import, summary, mapping, ambiguous, unmapped }.
//
// The file itself stays where it is, forever, so a vet can check any imported line against their own source.
// Parsing happens OUTSIDE the request transaction (it reads a file and may run a worker thread); only the inserts
// are inside one.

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

async function GET(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    try {
      const imports = await sql`
        SELECT id, filename, kind, status, counts, row_count, error, created_at, parsed_at, committed_at, undone_at
        FROM clinic_imports
        WHERE provider_id = ${a.providerId}
        ORDER BY created_at DESC
        LIMIT 50
      `;
      return Response.json({ imports, available: true });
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

const PARSE_ERRORS = {
  kind_not_supported_yet: "We can't read that kind of file yet. Send a CSV or an Excel file.",
  kind_unknown: "That file isn't a CSV or an Excel file.",
  file_unreadable: "That file couldn't be read.",
  file_empty: "That file has no rows.",
  no_headers: "That file has no column headings in its first row.",
};

async function POST(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, userId } = a;
    const body = await request.json().catch(() => ({}));
    const key = typeof body.key === "string" ? body.key.slice(0, 300) : "";
    const filename = typeof body.filename === "string" ? body.filename.trim().slice(0, 255) : "";
    if (!key || !filename) {
      return Response.json({ error: "key_and_filename_required", code: "key_and_filename_required" }, { status: 400 });
    }

    // 1. The file, by its key, which must be this provider's own (readImportBytes checks that).
    let bytes;
    try {
      bytes = await readImportBytes(key, providerId);
    } catch (e) {
      console.error("[POST clinic/imports] read failed:", e?.message);
      bytes = null;
    }
    if (!bytes) {
      return Response.json({ error: "That file couldn't be read.", code: "file_unreadable" }, { status: 400 });
    }

    // 2. Read it into rows, outside any transaction.
    const parsed = await parseImportFile({ bytes, filename, mimeType: body.mimeType });
    if (parsed.error) {
      return Response.json(
        { error: PARSE_ERRORS[parsed.error] ?? "That file couldn't be read.", code: parsed.error },
        { status: 400 },
      );
    }

    // 3. Guess the columns and read every row. Still nothing written.
    const { mapping, ambiguous, unmapped } = guessMapping(parsed.headers);
    const shape = mappedShape(mapping);
    const drafts = parsed.rows.map((row) => buildDraft(row, mapping));
    const summary = summarize(drafts);

    // 4. Store the import and its rows. The clinic file itself is untouched until the vet commits.
    try {
      const created = await sql`
        INSERT INTO clinic_imports (
          provider_id, filename, storage_key, kind, status, mapping, unmapped, counts, row_count,
          created_by_user_id, parsed_at
        ) VALUES (
          ${providerId}, ${filename}, ${key}, ${parsed.kind}, 'review', ${JSON.stringify(mapping)},
          ${JSON.stringify(unmapped)}, ${JSON.stringify(summary)}, ${drafts.length}, ${userId}, now()
        )
        RETURNING *
      `;
      const record = created[0];

      for (const [index, draft] of drafts.entries()) {
        const status = draft.blocking ? "empty" : draft.issues.length > 0 ? "flagged" : "ready";
        await sql`
          INSERT INTO clinic_import_rows (
            import_id, provider_id, row_number, raw, parsed, proposed, issues, status
          ) VALUES (
            ${record.id}, ${providerId}, ${index + 1}, ${JSON.stringify(parsed.rows[index] ?? {})},
            ${JSON.stringify({ client: draft.client, patient: draft.patient, visit: draft.visit, treatment: draft.treatment })},
            ${JSON.stringify(draft.proposed)}, ${JSON.stringify(draft.issues)}, ${status}
          )
        `;
      }

      return Response.json(
        {
          import: record,
          summary,
          mapping,
          ambiguous,
          unmapped,
          shape,
          truncated: parsed.truncated === true,
        },
        { status: 201 },
      );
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

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
export { wrappedGET as GET, wrappedPOST as POST };
