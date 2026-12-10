import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { isMissingSchema } from "@/app/api/utils/recordLink";
import { isRecordId } from "@/app/api/utils/sharedWrites";
import { PLAN_SELECT, TIME_RE, attachChanges, notifyPlanChanged, presentPlan, timesEvery } from "@/app/api/utils/carePlans";

// PATCH /api/providers/[id]/care-plans/[planId]
//   { action: "withdraw" } — the business takes back a treatment reminder the owner has not answered yet (0177). An
//     accepted one is the owner's routine and cannot be withdrawn.
//   { action: "update", title, dose?, everyHours + firstTime | times, durationDays?, startDate?, instructions? } — the
//     business changes a treatment it sent (0188). Still waiting: the change goes straight in (the owner still accepts or
//     declines the treatment, and sees what changed). Already accepted: the change waits for the owner or family, who
//     see old against new and accept or decline it; nothing on their phone changes until they accept.

function scheduleFrom(body) {
  let times = null;
  if (body.everyHours != null) times = timesEvery(body.everyHours, body.firstTime ?? "08:00");
  else if (Array.isArray(body.times)) times = body.times.map(String);
  if (!times || times.length === 0 || times.some((t) => !TIME_RE.test(t))) return null;
  return times;
}

async function update(body, { providerId, planId }) {
  const session = await auth();
  const staffUserId = await resolveUserId(session.user.id);
  if (staffUserId === null) return Response.json({ error: "User profile not found" }, { status: 404 });
  const times = scheduleFrom(body);
  if (!times) {
    return Response.json({ error: "Choose how often (every N hours or set times)", code: "bad_schedule" }, { status: 400 });
  }
  const durationDays = body.durationDays == null || body.durationDays === "" ? null : Number(body.durationDays);
  const startDate =
    typeof body.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.startDate) ? body.startDate : null;
  let result;
  try {
    [result] = await withSavepoint(
      () => sql`
        SELECT outcome, change_id FROM app_provider_update_care_plan(
          ${planId}::int, ${providerId}::int, ${String(body.title ?? "")}, ${body.dose ? String(body.dose) : null},
          ${times}::text[], ${Number.isInteger(durationDays) ? durationDays : null}::int, ${startDate}::date,
          ${body.instructions ? String(body.instructions) : null}
        )
      `,
    );
  } catch (error) {
    if (isMissingSchema(error)) {
      return Response.json({ error: "Changing a treatment is not available yet", code: "changes_unavailable" }, { status: 409 });
    }
    throw error;
  }
  const outcome = result?.outcome;
  if (outcome === "not_found") return Response.json({ error: "Not found" }, { status: 404 });
  if (outcome === "not_allowed") {
    return Response.json(
      { error: "Your team needs active access to this pet's record to change a treatment.", code: "no_access" },
      { status: 403 },
    );
  }
  if (outcome === "not_editable") {
    return Response.json({ error: "This treatment can no longer be changed.", code: "not_editable" }, { status: 409 });
  }
  if (outcome === "bad_data") {
    return Response.json({ error: "Check the treatment's details.", code: "bad_data" }, { status: 400 });
  }
  const [row] = await PLAN_SELECT(sql`c.id = ${planId}`);
  if (outcome === "proposed") await notifyPlanChanged({ plan: row, changeId: result.change_id, actor: staffUserId });
  const [plan] = await attachChanges([presentPlan(row)]);
  return Response.json({ status: outcome, plan });
}

async function PATCH(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const p = await params;
    const providerId = String(p?.id ?? "");
    const planId = String(p?.planId ?? "");
    if (!isRecordId(providerId) || !isRecordId(planId)) return Response.json({ error: "Not found" }, { status: 404 });
    const body = (await request.json().catch(() => null)) ?? {};
    if (body.action === "update") return await update(body, { providerId, planId });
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
    return Response.json({ error: "Failed to change the treatment" }, { status: 500 });
  }
}

const wrappedPATCH = withRequestContext(PATCH);
export { wrappedPATCH as PATCH };
