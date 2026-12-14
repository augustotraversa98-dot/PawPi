import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { clinicUnavailableResponse, isMissingClinicTable } from "@/app/api/utils/clinicFile";
import { clinicNow, writeImportRows } from "@/app/api/utils/clinicImportWrite";

// POST /api/providers/[id]/clinic/imports/[importId]/commit — write a reviewed import into the clinic file.
//
// This is the only place the import touches the clinic file, and it only runs when a vet asks it to. Pressing commit
// IS the confirmation of the codes the preview proposed (species_key, visit_type, body_systems, vaccine_key): a vet
// who disagrees with one corrects the row first, or clears it.
//
// RULES, in order of importance:
//   • No duplicate people or animals, and above all no MERGED ones: utils/clinicImportMatch.js decides, and a row
//     that fits two of them fails for the vet to look at.
//   • No duplicate history: the same visit, dose or appointment is written once, so re-importing a file adds nothing.
//   • An appointment still to come also gets a calendar entry; a past or cancelled one does not. Nobody is notified.
//   • Rows the vet skipped, and rows with nothing in them, are left alone.
//   • Every row written carries this import's id, so the whole run can be undone in one act.
//   • A row that fails is marked `failed` and the rest carry on (utils/clinicImportWrite.js).
//   • A row already imported is never written twice, so a commit can be run again after a failure.
//   • ONE commit at a time, and at most ROW_BUDGET rows per call. Two parallel commits used to both answer 200 and
//     write every record twice. The import is locked FOR UPDATE and parked in 'committing' while a batch runs; the
//     answer says how many rows remain, and the panel calls again until none do.

/** Rows written per call: it bounds one request's time, not the import's size. */
const ROW_BUDGET = 500;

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

async function POST(request, { params }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, importId, userId } = a;

    try {
      // Lock the import row, so two commits of the same file cannot both run. The second waits here and then sees
      // 'committing' or 'committed'.
      const found = await sql`
        SELECT * FROM clinic_imports
        WHERE id = ${importId} AND provider_id = ${providerId}
        FOR UPDATE
      `;
      if (found.length === 0) {
        return Response.json({ error: "import_not_found", code: "import_not_found" }, { status: 404 });
      }
      const record = found[0];
      if (record.status === "committed") {
        return Response.json(
          { error: "This import has already been applied.", code: "import_committed" },
          { status: 409 },
        );
      }
      if (record.status === "undone") {
        return Response.json(
          { error: "This import was undone. Upload the file again.", code: "import_undone" },
          { status: 409 },
        );
      }
      // 'committing' is NOT refused here: it is how a long import continues. Two commits cannot interleave because
      // the SELECT above holds this row's lock for the whole transaction, so a second request waits and then writes
      // the NEXT batch — which is what it should do. Writing the same row twice is prevented three ways over: the
      // lock, the row's own 'imported' status, and the visit/treatment match below.
      await sql`
        UPDATE clinic_imports SET status = 'committing', committing_at = now(), updated_at = now()
        WHERE id = ${importId} AND provider_id = ${providerId}
      `;

      // Two files of one clinic saved at the same moment would each create the same person.
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`clinic_import:${providerId}`}))`;

      // Rows that failed before go last, so a file full of them can never keep the good ones from being reached.
      const [{ n: pending }] = await sql`
        SELECT count(*)::int AS n FROM clinic_import_rows
        WHERE import_id = ${importId} AND provider_id = ${providerId}
          AND status NOT IN ('skipped', 'empty', 'imported', 'failed')
      `;
      const rows = await sql`
        SELECT id, row_number, parsed, proposed, status FROM clinic_import_rows
        WHERE import_id = ${importId} AND provider_id = ${providerId}
          AND status NOT IN ('skipped', 'empty', 'imported')
        ORDER BY (status = 'failed'),
          -- The rows that say most about the person first (evidence() in clinicImportMatch.js).
          num_nonnulls(parsed->'client'->>'doc_number', parsed->'client'->>'email', parsed->'client'->>'phone',
                       parsed->'client'->>'external_ref') DESC,
          row_number ASC
        LIMIT ${ROW_BUDGET}
      `;
      const { timeZone, ...now } = await clinicNow(providerId);
      const { written, reused, failed } = await writeImportRows({
        providerId: Number(providerId),
        importId,
        userId,
        rows,
        now,
        timeZone,
      });

      // The import's own totals add up over its calls.
      const before = record.status === "committing" ? record.counts ?? {} : {};
      const sum = (a, b) => Object.fromEntries(Object.entries(b).map(([key, n]) => [key, n + (a?.[key] ?? 0)]));
      const remaining = Math.max(0, pending - rows.filter((row) => row.status !== "failed").length);
      const done = remaining === 0;
      const nothingWrote = Object.values(written).every((n) => n === 0) && Object.values(reused).every((n) => n === 0);
      const status = !done ? "committing" : failed.length > 0 && nothingWrote ? "failed" : "committed";

      const updated = await sql`
        UPDATE clinic_imports SET
          status = ${status},
          counts = counts || (${JSON.stringify({ written: sum(before.written, written), reused: sum(before.reused, reused), failed: failed.length, remaining })}::text)::jsonb,
          committed_at = CASE WHEN ${done} THEN now() ELSE committed_at END,
          committing_at = CASE WHEN ${done} THEN NULL ELSE committing_at END,
          committed_by_user_id = ${userId},
          error = ${failed.length > 0 ? `${failed.length} row(s) could not be imported` : null},
          updated_at = now()
        WHERE id = ${importId} AND provider_id = ${providerId}
        RETURNING *
      `;

      return Response.json({ import: updated[0], written, reused, failed, remaining, done });
    } catch (e) {
      if (isMissingClinicTable(e)) return clinicUnavailableResponse();
      throw e;
    }
  } catch (error) {
    if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
    console.error("[POST /api/providers/[id]/clinic/imports/[importId]/commit] Error:", error.message);
    return Response.json({ error: "Failed to apply the import" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedPOST = withRequestContext(POST);
export { wrappedPOST as POST };
