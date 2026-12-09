import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { isMissingSchema } from "@/app/api/utils/recordLink";
import { isRecordId } from "@/app/api/utils/sharedWrites";

// PATCH /api/providers/[id]/care-plans/[planId] { action: "withdraw" } — the business takes back a treatment reminder the
// owner has not answered yet (0177). An accepted one is the owner's routine and cannot be withdrawn.
async function PATCH(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const p = await params;
    const providerId = String(p?.id ?? "");
    const planId = String(p?.planId ?? "");
    if (!isRecordId(providerId) || !isRecordId(planId)) return Response.json({ error: "Not found" }, { status: 404 });
    const body = (await request.json().catch(() => null)) ?? {};
    if (body.action !== "withdraw") return Response.json({ error: "Unknown action" }, { status: 400 });
    let outcome;
    try {
      [{ outcome }] = await withSavepoint(
        () => sql`SELECT app_provider_withdraw_care_plan(${planId}::int, ${providerId}::int) AS outcome`,
      );
    } catch (error) {
      if (isMissingSchema(error)) return Response.json({ error: "Not found" }, { status: 404 });
      throw error;
    }
    if (outcome === "withdrawn") return Response.json({ status: "withdrawn" });
    if (outcome === "not_waiting") {
      return Response.json({ error: "The owner already answered it.", code: "not_waiting" }, { status: 409 });
    }
    return Response.json({ error: "Not found" }, { status: 404 });
  } catch (error) {
    console.error("[provider care-plan PATCH] Error:", error?.message);
    return Response.json({ error: "Failed to withdraw the treatment" }, { status: 500 });
  }
}

const wrappedPATCH = withRequestContext(PATCH);
export { wrappedPATCH as PATCH };
