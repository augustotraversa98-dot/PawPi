import sql from "@/app/api/utils/sql";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { summaryIdFrom, visitStaffGate } from "@/app/api/utils/visitAccess";
import {
  isMissingVisitTable,
  loadBusinessSummary,
  presentForBusiness,
  summarizeVisit,
  visitsUnavailableResponse,
} from "@/app/api/utils/visitSummaries";

// POST /api/providers/[id]/visit-summaries/[summaryId]/summarize → { summary, degraded, reason? }
//
// "Write the summary again" from the saved transcript (when Claude failed the first time, or the vet wants a fresh one).
// It replaces the sections only when Claude answers; a failure leaves the vet's text untouched. Rate limited like the
// first summary (visit_summary_*). No transaction is held while the model writes.

const prepare = withRequestContext(async (request, ctx) => {
  const gate = await visitStaffGate(ctx.params);
  if (gate instanceof Response) return gate;
  const id = summaryIdFrom(ctx.params);
  if (!id) return Response.json({ error: "Not found" }, { status: 404 });
  let row;
  try {
    row = await withSavepoint(() => loadBusinessSummary(gate.providerId, id));
  } catch (e) {
    if (isMissingVisitTable(e)) return visitsUnavailableResponse();
    throw e;
  }
  if (!row) return Response.json({ error: "Not found" }, { status: 404 });
  if (!String(row.transcript ?? "").trim()) {
    return Response.json({ error: "This visit has no recording", code: "no_transcript" }, { status: 400 });
  }
  const limited =
    (await enforceRateLimit("visit_summary", request, { userId: gate.userId })) ||
    (await enforceRateLimit("visit_summary_daily", request, { userId: gate.userId })) ||
    (await enforceRateLimit("visit_summary_all_daily", request, { subject: "visit-summary:all" }));
  if (limited) return limited;
  return { gate, id, row };
});

const save = (gate, id, summary) =>
  withRequestContext(async () => {
    await sql`
      UPDATE vet_visit_summaries SET summary = ${JSON.stringify(summary)}::jsonb, updated_at = now()
      WHERE id = ${id} AND provider_id = ${gate.providerId} AND deleted_at IS NULL
    `;
    return { row: await loadBusinessSummary(gate.providerId, id) };
  });

const reread = (gate, id) => withRequestContext(async () => ({ row: await loadBusinessSummary(gate.providerId, id) }));

async function POST(request, ctx) {
  try {
    const prepared = await prepare(request, ctx);
    if (prepared instanceof Response) return prepared;
    const { gate, id, row } = prepared;
    const result = await summarizeVisit({
      transcript: row.transcript,
      language: row.language,
      petName: row.linked_pet_name ?? row.pet_name ?? null,
      species: row.linked_pet_species ?? row.pet_species ?? null,
    });
    const done = result.degraded ? await reread(gate, id)(request, ctx) : await save(gate, id, result.summary)(request, ctx);
    if (done instanceof Response) return done;
    console.log(`[visit-summaries] resummarize ${JSON.stringify({ outcome: result.degraded ? `degraded_${result.reason}` : "ok" })}`);
    return Response.json({ summary: presentForBusiness(done.row), degraded: result.degraded, reason: result.reason ?? null });
  } catch (error) {
    console.error(`[visit-summaries] resummarize failed (${error?.name || "Error"})`);
    return Response.json({ error: "Failed to write the summary" }, { status: 500 });
  }
}

export { POST };
