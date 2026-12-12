import sql from "@/app/api/utils/sql";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { summaryIdFrom, visitStaffGate } from "@/app/api/utils/visitAccess";
import {
  isMissingVisitTable,
  loadBusinessSummary,
  presentForBusiness,
  summaryIsEmpty,
  visitsUnavailableResponse,
} from "@/app/api/utils/visitSummaries";

// /api/providers/[id]/visit-summaries/[summaryId]/share — put the summary on the pet's PawPi record (migration 0202).
//   POST   → { summary }  shared_at = now, status 'final'. The owner (and their family) now read it under
//            "Visit <date> summary" in the pet's vet record. Only for a visit linked to a PawPi pet through one of this
//            business's bookings (the table's WITH CHECK repeats that).
//   DELETE → { summary }  takes it off the record again (the business keeps it).
// Any active staff of the vet business.

async function load(gate, id) {
  try {
    return await withSavepoint(() => loadBusinessSummary(gate.providerId, id));
  } catch (e) {
    if (isMissingVisitTable(e)) return visitsUnavailableResponse();
    throw e;
  }
}

async function POST(request, ctx) {
  try {
    const gate = await visitStaffGate(ctx.params);
    if (gate instanceof Response) return gate;
    const id = summaryIdFrom(ctx.params);
    const row = id ? await load(gate, id) : null;
    if (row instanceof Response) return row;
    if (!row) return Response.json({ error: "Not found" }, { status: 404 });
    if (row.pet_id == null || row.owner_user_id == null) {
      return Response.json(
        { error: "This visit isn't linked to a PawPi pet. Email it to the owner instead.", code: "not_linked" },
        { status: 409 },
      );
    }
    if (summaryIsEmpty(row.summary)) {
      return Response.json({ error: "Write the summary first", code: "empty_summary" }, { status: 400 });
    }
    await sql`
      UPDATE vet_visit_summaries
      SET shared_at = COALESCE(shared_at, now()), status = 'final', updated_at = now()
      WHERE id = ${id} AND provider_id = ${gate.providerId} AND deleted_at IS NULL
    `;
    return Response.json({ summary: presentForBusiness(await loadBusinessSummary(gate.providerId, id)) });
  } catch (error) {
    console.error(`[visit-summaries] share failed (${error?.name || "Error"})`);
    return Response.json({ error: "Failed to save it to the pet's record" }, { status: 500 });
  }
}

async function DELETE(request, ctx) {
  try {
    const gate = await visitStaffGate(ctx.params);
    if (gate instanceof Response) return gate;
    const id = summaryIdFrom(ctx.params);
    const row = id ? await load(gate, id) : null;
    if (row instanceof Response) return row;
    if (!row) return Response.json({ error: "Not found" }, { status: 404 });
    await sql`
      UPDATE vet_visit_summaries SET shared_at = NULL, updated_at = now()
      WHERE id = ${id} AND provider_id = ${gate.providerId} AND deleted_at IS NULL
    `;
    return Response.json({ summary: presentForBusiness(await loadBusinessSummary(gate.providerId, id)) });
  } catch (error) {
    console.error(`[visit-summaries] unshare failed (${error?.name || "Error"})`);
    return Response.json({ error: "Failed to update the pet's record" }, { status: 500 });
  }
}

const wrappedPOST = withRequestContext(POST);
const wrappedDELETE = withRequestContext(DELETE);
export { wrappedPOST as POST, wrappedDELETE as DELETE };
