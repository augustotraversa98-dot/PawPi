import sql from "@/app/api/utils/sql";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { CLINIC_PLAN_SELECT, authorizeClinicPatient as authorize, clinicPlanFields, presentClinicPlan } from "@/app/api/utils/clinicCarePlans";

// PATCH /api/providers/[id]/clinic/patients/[patientId]/care-plans/[planId] — while a reminder is still waiting for the
// owner to join (0225), the clinic changes it ({ action: "update", ...fields }) or takes it back ({ action: "withdraw" }).
// Once delivered it is the owner's to answer, and changes go through the shared record.

async function PATCH(request, { params }) {
  try {
    const p = await params;
    const a = await authorize(p);
    if (a.response) return a.response;
    const planId = Number(p.planId);
    const body = (await request.json().catch(() => null)) ?? {};
    let fields = null;
    if (body.action !== "withdraw") {
      const parsed = clinicPlanFields(body);
      if (parsed.problem) return Response.json({ error: "Check the treatment's details.", code: "bad_data" }, { status: 400 });
      fields = parsed.fields;
    }
    const row = await withSavepoint(async () => {
      const [changed] = fields
        ? await sql`
            UPDATE clinic_care_plans SET kind = ${fields.kind}, title = ${fields.title}, dose = ${fields.dose},
              times = ${fields.times}::text[], duration_days = ${fields.durationDays}, start_date = ${fields.startDate}::date,
              instructions = ${fields.instructions}, updated_at = now()
            WHERE id = ${planId} AND patient_id = ${a.patient.id} AND status = 'pending' RETURNING id`
        : await sql`
            UPDATE clinic_care_plans SET status = 'withdrawn', updated_at = now()
            WHERE id = ${planId} AND patient_id = ${a.patient.id} AND status = 'pending' RETURNING id`;
      return changed ? (await CLINIC_PLAN_SELECT(sql`c.id = ${changed.id}`))[0] : null;
    });
    if (!row) {
      return Response.json({ error: "This treatment can no longer be changed.", code: "not_editable" }, { status: 409 });
    }
    return Response.json({ plan: presentClinicPlan(row), status: "updated" });
  } catch (error) {
    if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
    console.error("[clinic care-plans PATCH] Error:", error?.message);
    return Response.json({ error: "Failed to change the treatment" }, { status: 500 });
  }
}

const wrappedPATCH = withRequestContext(PATCH);
export { wrappedPATCH as PATCH };
