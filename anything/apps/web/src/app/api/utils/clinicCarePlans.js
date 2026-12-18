import sql from "./sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "./providerAuth";
import { resolveUserId } from "./currentUser";
import { withSavepoint } from "./requestContext";
import { PLAN_SELECT, TIME_RE, sentBody, timesEvery } from "./carePlans";
import { safeNotifyIsolated } from "./notify";

// Reminders a clinic writes on a patient it imported (0225). They wait on the clinic's record until the owner's pet is
// linked to that patient; then the owner delivers them and each becomes an ordinary treatment reminder (0177) that rings
// their bell and waits for them to accept or decline it.

/** Any active staff of the clinic, on one of its own patients: { userId, providerId, patient } or { response }. */
export async function authorizeClinicPatient(params) {
  const session = await auth();
  if (!session?.user?.id) return { response: Response.json({ error: "Unauthorized" }, { status: 401 }) };
  const userId = await resolveUserId(session.user.id);
  if (userId === null) return { response: Response.json({ error: "User profile not found" }, { status: 404 }) };
  await requireProviderRole(params.id, userId, ALL_PROVIDER_ROLES);
  const patientId = Number(params.patientId);
  if (!Number.isInteger(patientId) || patientId <= 0) return { response: Response.json({ error: "Not found" }, { status: 404 }) };
  const [patient] = await sql`
    SELECT id, pet_id FROM clinic_patients WHERE id = ${patientId} AND provider_id = ${params.id} AND deleted_at IS NULL`;
  if (!patient) return { response: Response.json({ error: "Not found" }, { status: 404 }) };
  return { userId, providerId: Number(params.id), patient };
}

/** The clinic's rows as the panel's reminders box reads them; a delivered one shows how the owner answered. */
export const CLINIC_PLAN_SELECT = (where) => sql`
  SELECT c.id, c.kind, c.title, c.dose, c.times, c.duration_days, c.start_date, c.instructions, c.created_at,
    c.status AS clinic_status, v.status AS sent_status, v.expires_at, v.responded_at, v.decline_reason,
    NULLIF(BTRIM(u.full_name), '') AS sent_by_name
  FROM clinic_care_plans c
  LEFT JOIN vet_care_plans v ON v.id = c.sent_plan_id
  LEFT JOIN user_profiles u ON u.id = c.created_by_user_id
  WHERE ${where}
  ORDER BY c.id DESC`;

const day = (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : value ? String(value).slice(0, 10) : null);

export function presentClinicPlan(row) {
  const sentExpired = row.sent_status === "waiting" && row.expires_at && new Date(row.expires_at) <= new Date();
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    dose: row.dose ?? null,
    times: row.times ?? [],
    durationDays: row.duration_days ?? null,
    startDate: day(row.start_date),
    instructions: row.instructions ?? null,
    sentByName: row.sent_by_name ?? null,
    createdAt: row.created_at,
    // pending (waiting for the owner to join) | withdrawn | once delivered, the owner's answer
    status: row.clinic_status === "sent" ? (sentExpired ? "expired" : row.sent_status ?? "waiting") : row.clinic_status,
    respondedAt: row.responded_at ?? null,
    declineReason: row.decline_reason ?? null,
  };
}

/** { kind, title, dose, times, durationDays, startDate, instructions } from a request body, or null. */
export function clinicPlanFields(body) {
  let times = null;
  if (body.everyHours != null) times = timesEvery(body.everyHours, body.firstTime ?? "08:00");
  else if (Array.isArray(body.times)) times = body.times.map(String);
  if (!times || times.length === 0 || times.length > 8 || times.some((t) => !TIME_RE.test(t))) return { problem: "bad_schedule" };
  const title = String(body.title ?? "").trim();
  const dose = body.dose ? String(body.dose).trim() : "";
  const instructions = body.instructions ? String(body.instructions).trim() : "";
  const durationDays = body.durationDays == null || body.durationDays === "" ? null : Number(body.durationDays);
  if (!title || title.length > 120 || dose.length > 120 || instructions.length > 1000) return { problem: "bad_data" };
  if (durationDays !== null && !(Number.isInteger(durationDays) && durationDays >= 1 && durationDays <= 365)) {
    return { problem: "bad_data" };
  }
  const today = new Date().toISOString().slice(0, 10);
  const startDate = typeof body.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.startDate) ? body.startDate : today;
  return {
    fields: {
      kind: body.kind === "task" ? "task" : "medication",
      title,
      dose: dose || null,
      times: [...new Set(times)].sort(),
      durationDays,
      startDate,
      instructions: instructions || null,
    },
  };
}

/**
 * Right after an owner's pet is linked to one of a clinic's patients: hand over what the clinic left waiting for them
 * and ring their bell for each. Runs as the owner. Never throws: the link already happened, and nothing waiting is lost
 * (it stays pending for the next try).
 */
export async function deliverClinicCarePlans({ patientId, actor }) {
  try {
    let ids = [];
    await withSavepoint(async () => {
      ids = (await sql`SELECT id FROM app_clinic_deliver_care_plans(${patientId}::int) AS id`).map((r) => r.id);
    });
    // notifyPlanSent asks the database who to tell as the vet who sent it; here it is the owner delivering, so the
    // owner's own bell rings: where they find the reminders to accept.
    for (const id of ids) {
      const [plan] = await PLAN_SELECT(sql`c.id = ${id}`);
      if (!plan) continue;
      const [{ locale }] = await sql`SELECT app_recipient_locale(${plan.owner_user_id}) AS locale`;
      await safeNotifyIsolated({
        recipient: plan.owner_user_id,
        actor: plan.sent_by_user_id ?? actor,
        type: "care_plan_sent",
        subjectRef: String(plan.pet_id),
        body: sentBody(locale, { vetName: plan.provider_name, petName: plan.pet_name, plan }),
      });
    }
    return ids.length;
  } catch (error) {
    console.error("[deliverClinicCarePlans] non-fatal:", error?.message);
    return 0;
  }
}
