import sql from "@/app/api/utils/sql";
import { withTransaction } from "@/app/api/utils/requestContext";
import { secretEquals } from "@/app/api/utils/secretCompare";
import { isMissingInsightsSchema, monthsToRefresh } from "@/app/api/utils/insights";

// POST /api/insights/refresh — rebuilds the anonymous aggregate cells (migration 0182) for the current and the previous
// month. MACHINE-TO-MACHINE: the Railway cron service `cron-insights-refresh` (scripts/cron/cron-trigger.mjs) posts here
// daily with the shared CRON_SECRET. app_refresh_insights is SECURITY DEFINER (it reads every contributing owner's logs and
// writes only k-anonymous cells); the run itself carries no user identity. Idempotent per month.
// Optional body { month: "YYYY-MM" } rebuilds just that month (backfill). Schema not applied yet → clean 200 no-op.

async function POST(request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return Response.json({ error: "scheduler not configured" }, { status: 503 });
  if (!secretEquals(request.headers.get("x-cron-secret") ?? "", secret)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await request.json().catch(() => ({}));
  const months = monthsToRefresh(new Date(), body?.month ?? null);
  const results = [];
  try {
    for (const month of months) {
      const cells = await withTransaction(async () => {
        const rows = await sql`SELECT app_refresh_insights(${month}::date) AS n`;
        return Number(rows[0]?.n ?? 0);
      });
      results.push({ month, cells });
    }
  } catch (e) {
    if (isMissingInsightsSchema(e)) return Response.json({ skipped: "schema not applied" });
    console.error("[POST /api/insights/refresh] Error:", e?.code ?? e?.message);
    return Response.json({ error: "refresh failed", results }, { status: 500 });
  }
  return Response.json({ results });
}

export { POST };
