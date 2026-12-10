import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { isMissingSchema } from "@/app/api/utils/recordLink";
import { isRecordId } from "@/app/api/utils/sharedWrites";
import { PLAN_SELECT, TIME_RE, attachChanges, notifyPlanSent, presentPlan, timesEvery } from "@/app/api/utils/carePlans";

// /api/providers/[id]/pets/[petId]/care-plans — a vet business sends a treatment reminder to the owner (0177,
// docs/vet-care-plans.md), and lists the ones it sent for this pet.
//
// Who may send is decided by the database (app_care_plan_can_send): active staff of this business, which has the vet
// capability and ACTIVE access to the pet's record now. Nothing reminds until the owner or family accepts it.
//
// POST body: { kind?: "medication"|"task", title, dose?, everyHours?: 1..24 (divides 24) + firstTime?: "HH:MM",
//              or times?: ["HH:MM", ...], durationDays?: 1..365 | null, startDate?: "YYYY-MM-DD", instructions? }

const ids = (params) => ({ providerId: String(params?.id ?? ""), petId: String(params?.petId ?? "") });

async function GET(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const { providerId, petId } = ids(await params);
    if (!isRecordId(providerId) || !isRecordId(petId)) return Response.json({ error: "Not found" }, { status: 404 });
    let rows;
    try {
      rows = await withSavepoint(() =>
        PLAN_SELECT(sql`c.provider_id = ${providerId} AND c.pet_id = ${petId}`),
      );
      const [{ can }] = await withSavepoint(
        () => sql`SELECT app_care_plan_can_send(${petId}::int, ${providerId}::int) AS can`,
      );
      return Response.json({ available: true, canSend: can === true, plans: await attachChanges(rows.map(presentPlan)) });
    } catch (error) {
      if (!isMissingSchema(error)) throw error;
      return Response.json({ available: false, canSend: false, plans: [] });
    }
  } catch (error) {
    console.error("[provider care-plans GET] Error:", error?.message);
    return Response.json({ error: "Failed to load treatment reminders" }, { status: 500 });
  }
}

async function POST(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const { providerId, petId } = ids(await params);
    if (!isRecordId(providerId) || !isRecordId(petId)) return Response.json({ error: "Not found" }, { status: 404 });
    const staffUserId = await resolveUserId(session.user.id);
    if (staffUserId === null) return Response.json({ error: "User profile not found" }, { status: 404 });

    const body = (await request.json().catch(() => null)) ?? {};
    const kind = body.kind === "task" ? "task" : "medication";
    let times = null;
    if (body.everyHours != null) times = timesEvery(body.everyHours, body.firstTime ?? "08:00");
    else if (Array.isArray(body.times)) times = body.times.map(String);
    if (!times || times.length === 0 || times.some((t) => !TIME_RE.test(t))) {
      return Response.json({ error: "Choose how often (every N hours or set times)", code: "bad_schedule" }, { status: 400 });
    }
    const durationDays = body.durationDays == null || body.durationDays === "" ? null : Number(body.durationDays);
    const today = new Date().toISOString().slice(0, 10);
    const startDate = typeof body.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.startDate) ? body.startDate : today;

    let result;
    try {
      [result] = await withSavepoint(
        () => sql`
          SELECT outcome, plan_id FROM app_provider_send_care_plan(
            ${petId}::int, ${providerId}::int, ${kind}, ${String(body.title ?? "")}, ${body.dose ? String(body.dose) : null},
            ${times}::text[], ${Number.isInteger(durationDays) ? durationDays : null}::int, ${startDate}::date,
            ${body.instructions ? String(body.instructions) : null}
          )
        `,
      );
    } catch (error) {
      if (isMissingSchema(error)) {
        return Response.json({ error: "Treatment reminders are not available yet", code: "care_plans_unavailable" }, { status: 409 });
      }
      throw error;
    }
    if (result?.outcome === "not_allowed") {
      return Response.json(
        { error: "Your team needs active access to this pet's record to send a treatment.", code: "no_access" },
        { status: 403 },
      );
    }
    if (result?.outcome === "too_many") {
      return Response.json({ error: "Too many treatments are waiting for this pet.", code: "too_many" }, { status: 429 });
    }
    if (result?.outcome !== "sent") {
      return Response.json({ error: "Check the treatment's details.", code: "bad_data" }, { status: 400 });
    }
    const [row] = await PLAN_SELECT(sql`c.id = ${result.plan_id}`);
    await notifyPlanSent({ plan: row, actor: staffUserId });
    return Response.json({ plan: presentPlan(row) }, { status: 201 });
  } catch (error) {
    console.error("[provider care-plans POST] Error:", error?.message);
    return Response.json({ error: "Failed to send the treatment" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
export { wrappedGET as GET, wrappedPOST as POST };
