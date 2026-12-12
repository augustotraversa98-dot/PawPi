import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { isMissingVisitTable, presentForOwner } from "@/app/api/utils/visitSummaries";

// GET /api/vet-record/visit-summaries?petId= → { summaries: [{ id, visit_date, clinic_name, summary, shared_at }] }
//
// The visit summaries a vet put on this pet's record (migration 0202), newest visit first: "Visit 12 Dec summary" in
// the pet's vet record. Owner or family of the pet (resolvePetLogOwner); RLS repeats it (owner_select / family_select,
// shared rows only). Read-only: the vet wrote it, the owner reads it. Never the transcript or the client details.
// Before 0202 is applied: an empty list.

async function GET(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const petId = new URL(request.url).searchParams.get("petId");
    const callerId = await resolveUserId(session.user.id);
    const gate = await resolvePetLogOwner(callerId, petId);
    if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });

    let rows = [];
    try {
      rows = await withSavepoint(
        () => sql`
          SELECT s.id, s.pet_id, s.visit_date, s.summary, s.shared_at, pr.name AS provider_name
          FROM vet_visit_summaries s
          JOIN providers pr ON pr.id = s.provider_id
          WHERE s.pet_id = ${petId}
            AND s.owner_user_id = ${gate.ownerUserId}
            AND s.shared_at IS NOT NULL
            AND s.deleted_at IS NULL
          ORDER BY s.visit_date DESC, s.id DESC
          LIMIT 50
        `,
      );
    } catch (e) {
      if (!isMissingVisitTable(e)) throw e;
    }
    return Response.json({ summaries: rows.map(presentForOwner) });
  } catch (error) {
    console.error(`[vet-record visit-summaries] failed (${error?.name || "Error"})`);
    return Response.json({ error: "Failed to load visit summaries" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
