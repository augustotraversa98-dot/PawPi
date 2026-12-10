import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { isMissingSchema } from "@/app/api/utils/recordLink";
import { isRecordId } from "@/app/api/utils/sharedWrites";
import { PLAN_SELECT, attachChanges, presentPlan } from "@/app/api/utils/carePlans";

// GET /api/care-plans?petId= — treatment reminders vets sent for this pet (0177, docs/vet-care-plans.md). The owner and
// active family read them (RLS: vet_care_plans_owner_read / _family_read); anyone else gets an empty list.
// Without petId: across the caller's pets, the plans waiting for an answer and the accepted ones still running
// (the Health "Today" card: review, and warn when the phone's notifications are off), and accepted ones with a change
// from the vet waiting for an answer. Each plan carries `changes` and `pendingChange` (0188).
async function GET(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const me = await resolveUserId(session.user.id);
    if (me === null) return Response.json({ error: "User profile not found" }, { status: 404 });
    const petId = new URL(request.url).searchParams.get("petId");
    if (petId !== null && !isRecordId(petId)) return Response.json({ error: "Invalid petId" }, { status: 400 });
    // Only as the pet's owner or family: a vet who also owns dogs must not get their business's plans here.
    const mine = sql`(EXISTS (SELECT 1 FROM pets p WHERE p.id = c.pet_id AND p.owner_user_id = ${me})
                      OR app_user_has_pet_family(c.pet_id))`;
    try {
      const rows = await withSavepoint(() =>
        petId !== null
          ? PLAN_SELECT(sql`${mine} AND c.pet_id = ${petId}`)
          : PLAN_SELECT(sql`${mine} AND
              ((c.status = 'waiting' AND c.expires_at > now())
               OR (c.status = 'accepted'
                   AND EXISTS (SELECT 1 FROM routines r
                               WHERE r.id = c.routine_id AND r.deleted_at IS NULL AND r.is_active)
                   AND (c.duration_days IS NULL OR c.responded_at > now() - make_interval(days => c.duration_days + 1))))
            `),
      );
      // An accepted treatment whose vet sent a change is shown too, until the change is answered (0188).
      let extra = [];
      if (petId === null) {
        let waitingIds = [];
        try {
          waitingIds = (
            await withSavepoint(
              () => sql`SELECT DISTINCT ch.plan_id AS id FROM vet_care_plan_changes ch
                        JOIN vet_care_plans c ON c.id = ch.plan_id
                        WHERE ch.status = 'waiting' AND c.status = 'accepted' AND ${mine}`,
            )
          ).map((r) => r.id);
        } catch (error) {
          if (!isMissingSchema(error)) throw error;
        }
        const have = new Set(rows.map((r) => r.id));
        const missing = waitingIds.filter((id) => !have.has(id));
        if (missing.length > 0) extra = await PLAN_SELECT(sql`c.id = ANY(${missing}::int[])`);
      }
      const plans = await attachChanges([...rows, ...extra].map(presentPlan));
      return Response.json({ available: true, plans });
    } catch (error) {
      if (!isMissingSchema(error)) throw error;
      return Response.json({ available: false, plans: [] });
    }
  } catch (error) {
    console.error("[care-plans GET] Error:", error?.message);
    return Response.json({ error: "Failed to load treatment reminders" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
