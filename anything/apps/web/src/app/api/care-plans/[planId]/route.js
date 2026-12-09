import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { isMissingSchema } from "@/app/api/utils/recordLink";
import { isRecordId } from "@/app/api/utils/sharedWrites";
import { jsonbWriteValue } from "@/app/api/utils/jsonb";
import { PLAN_SELECT, TIME_RE, courseDates, notifyPlanAnswered, presentPlan, shiftTimes } from "@/app/api/utils/carePlans";

// POST /api/care-plans/[planId] — the owner (or active family) answers a treatment reminder a vet sent (0177).
//   { action: "accept", firstTime?: "HH:MM", today?: "YYYY-MM-DD" }  → creates the medication routine, then accepts
//   { action: "decline", reason?: "already_giving"|"wrong_pet"|"other" }
// Accepting is one request: the routine and the answer commit together or not at all (request transaction). The
// routine is an ordinary one: it can be paused, edited or deleted later and stays after the vet's access ends.

const OUTCOME_ERRORS = {
  not_found: [404, "Not found"],
  not_waiting: [409, "This treatment was already answered."],
  expired: [410, "This treatment expired. Ask your vet to send it again."],
  access_ended: [410, "This vet no longer has access to your pet's record."],
  bad_routine: [400, "Could not create the reminder."],
};

async function POST(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const me = await resolveUserId(session.user.id);
    if (me === null) return Response.json({ error: "User profile not found" }, { status: 404 });
    const planId = String((await params)?.planId ?? "");
    if (!isRecordId(planId)) return Response.json({ error: "Not found" }, { status: 404 });
    const body = (await request.json().catch(() => null)) ?? {};
    if (body.action !== "accept" && body.action !== "decline") {
      return Response.json({ error: "Unknown action" }, { status: 400 });
    }

    let plan;
    try {
      [plan] = await withSavepoint(() => PLAN_SELECT(sql`c.id = ${planId}`));
    } catch (error) {
      if (isMissingSchema(error)) return Response.json({ error: "Not found" }, { status: 404 });
      throw error;
    }
    if (!plan) return Response.json({ error: "Not found" }, { status: 404 });

    let routine = null;
    if (body.action === "accept") {
      let times = plan.times ?? [];
      if (body.firstTime != null && body.firstTime !== "") {
        if (!TIME_RE.test(String(body.firstTime))) {
          return Response.json({ error: "Invalid time", code: "bad_time" }, { status: 400 });
        }
        times = shiftTimes(times, String(body.firstTime));
      }
      // The phone's own day decides "today" (a course accepted at 23:30 in Buenos Aires starts that day, not UTC's next).
      const today =
        typeof body.today === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.today)
          ? body.today
          : new Date().toISOString().slice(0, 10);
      const { startDate, endDate } = courseDates(plan, today);
      const details = {
        medicationName: plan.title,
        dose: plan.dose ?? undefined,
        prescribedBy: plan.provider_name ?? undefined,
        // Who prescribed it, for the routine: locked in the editor, tappable (Chat / View profile).
        prescribedByProviderId: plan.provider_id ?? undefined,
        instructions: plan.instructions ?? undefined,
        startDate,
        endDate: endDate ?? undefined,
        carePlanId: plan.id,
      };
      // Owner or family only: the plan row is visible to staff too, so check the pet the same way routines do.
      const [pet] = await sql`
        SELECT owner_user_id FROM pets
        WHERE id = ${plan.pet_id} AND (owner_user_id = ${me} OR app_user_has_pet_family(id))
      `;
      if (!pet) return Response.json({ error: "Not found" }, { status: 404 });
      [routine] = await sql`
        INSERT INTO routines (pet_id, owner_user_id, routine_type, is_active, title, description, medication_details,
                              frequency, times, notification_enabled, time_sensitive, notes)
        VALUES (${plan.pet_id}, ${pet.owner_user_id}, 'medication', true, ${plan.title}, ${plan.dose ?? null},
                ${sql.json(jsonbWriteValue(details))}, ${times.length === 2 ? "twice_daily" : "daily"}, ${times},
                true, true, ${plan.instructions ?? null})
        RETURNING *
      `;
    }

    const [{ outcome }] = await sql`
      SELECT app_respond_care_plan(${planId}::int, ${body.action === "accept"}, ${routine?.id ?? null}::int,
                                   ${body.action === "decline" && body.reason ? String(body.reason) : null}) AS outcome
    `;
    if (outcome !== "accepted" && outcome !== "declined") {
      // A refused answer leaves no reminder behind. (The request still commits, so an expired / access-ended plan
      // keeps its new status.)
      if (routine) await sql`DELETE FROM routines WHERE id = ${routine.id}`;
      const [status, error] = OUTCOME_ERRORS[outcome] ?? [400, "Could not answer"];
      return Response.json({ error, code: outcome }, { status });
    }
    const [fresh] = await PLAN_SELECT(sql`c.id = ${planId}`);
    await notifyPlanAnswered({ plan: fresh, accepted: outcome === "accepted", actor: me });
    return Response.json({ plan: presentPlan(fresh), routine });
  } catch (error) {
    console.error("[care-plans POST] Error:", error?.message);
    return Response.json({ error: "Failed to answer the treatment" }, { status: 500 });
  }
}

const wrappedPOST = withRequestContext(POST);
export { wrappedPOST as POST };
