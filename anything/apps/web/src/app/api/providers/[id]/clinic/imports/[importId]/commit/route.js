import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { clinicUnavailableResponse, isMissingClinicTable } from "@/app/api/utils/clinicFile";
import { startsWork } from "@/app/api/utils/clinicImportRun";

// POST /api/providers/[id]/clinic/imports/[importId]/commit — the vet says yes: save this import into the clinic file.
//
// Pressing commit IS the confirmation of the codes the preview proposed (species_key, visit_type, body_systems,
// vaccine_key). It answers 202 at once; utils/clinicImportRun.js saves the rows, batch after batch, whether or not the
// browser is still there. Asked again on an import that stopped half way, it carries on from the rows still to save.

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

const REFUSALS = {
  committed: ["import_committed", "This import has already been applied."],
  undone: ["import_undone", "This import was undone. Upload the file again."],
  parsing: ["import_reading", "We are still reading this file."],
  failed: ["import_unread", "This file could not be read."],
};

async function POST(_request, { params, after }) {
  try {
    const a = await authorize(params);
    if (a.response) return a.response;
    const { providerId, importId, userId } = a;
    try {
      const [started] = await sql`
        UPDATE clinic_imports SET status = 'committing', committing_at = now(), error = NULL, updated_at = now()
        WHERE id = ${importId} AND provider_id = ${providerId} AND parsed_at IS NOT NULL
          AND status IN ('review', 'committing', 'failed')
        RETURNING id, status`;
      if (!started) {
        const [found] = await sql`SELECT status FROM clinic_imports WHERE id = ${importId} AND provider_id = ${providerId}`;
        if (!found) return Response.json({ error: "import_not_found", code: "import_not_found" }, { status: 404 });
        const [code, error] = REFUSALS[found.status] ?? REFUSALS.failed;
        return Response.json({ error, code }, { status: 409 });
      }
      after.work = [providerId, userId];
      return Response.json({ import: started }, { status: 202 });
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

const startsPOST = startsWork(POST);
export { startsPOST as POST };
