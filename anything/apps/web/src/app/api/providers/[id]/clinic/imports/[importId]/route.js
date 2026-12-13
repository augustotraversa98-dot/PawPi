import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { clinicUnavailableResponse, isMissingClinicTable } from "@/app/api/utils/clinicFile";
import { IMPORT_FIELDS, buildDraft, mappedShape, summarize } from "@/app/api/utils/clinicImportMapping";

// One import (migration 0212).
//   GET   ?status=&limit=&offset=  the import, with its rows: what the file said, what we read, what we could not.
//   PATCH { mapping }              the vet corrects which column is which. Every row is read again from its own
//                                  stored `raw`, so the file is never re-uploaded and nothing is lost.
//
// A committed import is read-only: its mapping cannot be changed afterwards, because rows in the clinic file already
// came from it. Undo it first.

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
  return { userId, providerId: params.id, importId };
}

const notFound = () =>
  Response.json({ error: "import_not_found", code: "import_not_found" }, { status: 404 });

async function GET(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, importId } = a;
    const { searchParams } = new URL(request.url);
    const status = searchParams.get("status");
    const limitRaw = Number(searchParams.get("limit"));
    const limit = Number.isInteger(limitRaw) && limitRaw > 0 && limitRaw <= 500 ? limitRaw : 100;
    const offsetRaw = Number(searchParams.get("offset"));
    const offset = Number.isInteger(offsetRaw) && offsetRaw >= 0 ? offsetRaw : 0;

    try {
      const found = await sql`
        SELECT * FROM clinic_imports WHERE id = ${importId} AND provider_id = ${providerId} LIMIT 1
      `;
      if (found.length === 0) return notFound();

      const rows = status
        ? await sql`
            SELECT * FROM clinic_import_rows
            WHERE import_id = ${importId} AND provider_id = ${providerId} AND status = ${status}
            ORDER BY row_number ASC
            LIMIT ${limit} OFFSET ${offset}
          `
        : await sql`
            SELECT * FROM clinic_import_rows
            WHERE import_id = ${importId} AND provider_id = ${providerId}
            ORDER BY row_number ASC
            LIMIT ${limit} OFFSET ${offset}
          `;

      return Response.json({ import: found[0], rows, limit, offset });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
    console.error("[GET /api/providers/[id]/clinic/imports/[importId]] Error:", error.message);
    return Response.json({ error: "Failed to load the import" }, { status: 500 });
  }
}

/** header -> field, keeping only fields that exist. A header mapped to null is "ignore this column", on purpose. */
function cleanMapping(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out = {};
  for (const [header, field] of Object.entries(value).slice(0, 60)) {
    if (typeof header !== "string" || header.length > 200) return null;
    if (field === null || field === "") {
      out[header] = null;
      continue;
    }
    if (typeof field !== "string" || !IMPORT_FIELDS.includes(field)) return null;
    out[header] = field;
  }
  return out;
}

async function PATCH(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, importId } = a;
    const body = await request.json().catch(() => ({}));
    const mapping = cleanMapping(body.mapping);
    if (!mapping) {
      return Response.json({ error: "mapping_invalid", code: "mapping_invalid" }, { status: 400 });
    }

    try {
      const found = await sql`
        SELECT * FROM clinic_imports WHERE id = ${importId} AND provider_id = ${providerId} LIMIT 1
      `;
      if (found.length === 0) return notFound();
      if (found[0].status === "committed" || found[0].status === "committing") {
        return Response.json(
          { error: "This import has already been applied. Undo it first.", code: "import_committed" },
          { status: 409 },
        );
      }

      // Read every row again from its own stored `raw`: the file is never fetched or parsed twice.
      const rows = await sql`
        SELECT id, row_number, raw FROM clinic_import_rows
        WHERE import_id = ${importId} AND provider_id = ${providerId}
        ORDER BY row_number ASC
      `;
      const drafts = [];
      for (const row of rows) {
        const draft = buildDraft(row.raw ?? {}, mapping);
        drafts.push(draft);
        const status = draft.blocking ? "empty" : draft.issues.length > 0 ? "flagged" : "ready";
        await sql`
          UPDATE clinic_import_rows SET
            parsed = ${JSON.stringify({
              client: draft.client,
              patient: draft.patient,
              visit: draft.visit,
              treatment: draft.treatment,
            })},
            proposed = ${JSON.stringify(draft.proposed)},
            issues = ${JSON.stringify(draft.issues)},
            status = ${status},
            updated_at = now()
          WHERE id = ${row.id} AND provider_id = ${providerId}
        `;
      }

      const summary = summarize(drafts);
      const updated = await sql`
        UPDATE clinic_imports SET
          mapping = ${JSON.stringify(mapping)},
          counts = ${JSON.stringify(summary)},
          status = 'review',
          error = NULL,
          updated_at = now()
        WHERE id = ${importId} AND provider_id = ${providerId}
        RETURNING *
      `;

      return Response.json({ import: updated[0], summary, shape: mappedShape(mapping) });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
    console.error("[PATCH /api/providers/[id]/clinic/imports/[importId]] Error:", error.message);
    return Response.json({ error: "Failed to save the mapping" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedGET = withRequestContext(GET);
const wrappedPATCH = withRequestContext(PATCH);
export { wrappedGET as GET, wrappedPATCH as PATCH };
