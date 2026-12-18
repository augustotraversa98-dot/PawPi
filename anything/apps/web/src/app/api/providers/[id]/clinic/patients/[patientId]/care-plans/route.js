import sql from "@/app/api/utils/sql";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { isMissingSchema } from "@/app/api/utils/recordLink";
import { CLINIC_PLAN_SELECT, authorizeClinicPatient as authorize, clinicPlanFields, presentClinicPlan } from "@/app/api/utils/clinicCarePlans";

// /api/providers/[id]/clinic/patients/[patientId]/care-plans — treatment reminders on a patient the clinic imported,
// whose owner is not in PawPi yet (0225). They wait here; when the owner joins and accepts this pet's history, each is
// sent to them like any reminder, and nothing starts until they accept it. Any active staff.
//   GET   { available, canSend, plans }   the same shape as a shared pet's reminders, so the panel uses one box
//   POST  { kind?, title, dose?, everyHours + firstTime | times, durationDays?, startDate?, instructions? }

const MAX_WAITING = 20;

const unavailable = () => Response.json({ available: false, canSend: false, plans: [] });

async function GET(request, { params }) {
  try {
    const a = await authorize(await params);
    if (a.response) return a.response;
    try {
      const rows = await withSavepoint(() => CLINIC_PLAN_SELECT(sql`c.patient_id = ${a.patient.id} AND c.provider_id = ${a.providerId}`));
      // Once the pet is in PawPi, reminders go through its shared record instead.
      return Response.json({ available: true, canSend: a.patient.pet_id === null, plans: rows.map(presentClinicPlan) });
    } catch (error) {
      if (!isMissingSchema(error)) throw error;
      return unavailable();
    }
  } catch (error) {
    if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
    console.error("[clinic care-plans GET] Error:", error?.message);
    return Response.json({ error: "Failed to load treatment reminders" }, { status: 500 });
  }
}

async function POST(request, { params }) {
  try {
    const a = await authorize(await params);
    if (a.response) return a.response;
    if (a.patient.pet_id !== null) {
      return Response.json({ error: "This pet is already in PawPi: send it from its shared record.", code: "linked" }, { status: 409 });
    }
    const { fields, problem } = clinicPlanFields((await request.json().catch(() => null)) ?? {});
    if (problem === "bad_schedule") {
      return Response.json({ error: "Choose how often (every N hours or set times)", code: "bad_schedule" }, { status: 400 });
    }
    if (problem) return Response.json({ error: "Check the treatment's details.", code: "bad_data" }, { status: 400 });
    let row;
    try {
      row = await withSavepoint(async () => {
        const [{ n }] = await sql`
          SELECT count(*)::int AS n FROM clinic_care_plans WHERE patient_id = ${a.patient.id} AND status = 'pending'`;
        if (n >= MAX_WAITING) return null;
        const [made] = await sql`
          INSERT INTO clinic_care_plans (provider_id, patient_id, created_by_user_id, kind, title, dose, times, duration_days,
                                         start_date, instructions)
          VALUES (${a.providerId}, ${a.patient.id}, ${a.userId}, ${fields.kind}, ${fields.title}, ${fields.dose},
                  ${fields.times}::text[], ${fields.durationDays}, ${fields.startDate}::date, ${fields.instructions})
          RETURNING id`;
        return (await CLINIC_PLAN_SELECT(sql`c.id = ${made.id}`))[0];
      });
    } catch (error) {
      if (isMissingSchema(error)) {
        return Response.json({ error: "Treatment reminders are not available yet", code: "care_plans_unavailable" }, { status: 409 });
      }
      throw error;
    }
    if (!row) return Response.json({ error: "Too many treatments are waiting for this pet.", code: "too_many" }, { status: 429 });
    return Response.json({ plan: presentClinicPlan(row) }, { status: 201 });
  } catch (error) {
    if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
    console.error("[clinic care-plans POST] Error:", error?.message);
    return Response.json({ error: "Failed to save the treatment" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
export { wrappedGET as GET, wrappedPOST as POST };
