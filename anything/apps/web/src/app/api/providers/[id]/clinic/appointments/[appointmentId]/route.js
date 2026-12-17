import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { clinicUnavailableResponse, isMissingClinicTable } from "@/app/api/utils/clinicFile";
import { normalize } from "@/app/api/utils/clinicImportMatch";
import { APPOINTMENT_MINUTES, appointmentFields, entryNotes } from "@/app/api/utils/clinicAppointments";

// PATCH /api/providers/[id]/clinic/appointments/[appointmentId] { date?, time?, status?, service?, vet_name?, notes? } —
// correct an appointment that came from another system. Any active staff; only the fields sent change. What the file said
// stays in clinic_import_rows.
//
// The calendar follows: an appointment still to come, with a time, is in it; without a time, cancelled or missed, it is not.
const OFF_CALENDAR = ["cancelled", "no_show"];

const REFUSALS = {
  date_invalid: [400, "That date doesn't exist."],
  time_invalid: [400, "Write the time like 14:30."],
  status_invalid: [400, "That status doesn't exist."],
  appointment_not_found: [404, "That appointment is gone. Refresh the page."],
};
const refuse = (code) => Response.json({ error: REFUSALS[code][1], code }, { status: REFUSALS[code][0] });

async function save({ providerId, appointmentId, userId, fields }) {
  const [now] = await sql`
    SELECT a.*, pr.time_zone, e.id AS entry_id, e.notes AS entry_notes, e.service_id AS entry_service,
      CASE WHEN a.status = 'scheduled' AND old.deleted_at IS NOT NULL THEN 'cancelled' ELSE a.status END AS status,
      coalesce((e.starts_at AT TIME ZONE pr.time_zone)::date, a.appointment_date)::text AS date,
      to_char(coalesce(e.starts_at, a.starts_at) AT TIME ZONE pr.time_zone, 'HH24:MI') AS time,
      extract(epoch FROM coalesce(e.ends_at, a.ends_at) - coalesce(e.starts_at, a.starts_at))::int / 60 AS minutes,
      p.name AS pet_name, p.species_key, c.name AS client_name, c.email AS client_email, c.phone AS client_phone
    FROM clinic_appointments a
    JOIN providers pr ON pr.id = a.provider_id
    LEFT JOIN provider_calendar_entries old ON old.id = a.calendar_entry_id
    LEFT JOIN provider_calendar_entries e ON e.id = a.calendar_entry_id AND e.deleted_at IS NULL
    LEFT JOIN clinic_patients p ON p.id = a.patient_id AND p.deleted_at IS NULL
    LEFT JOIN clinic_clients c ON c.id = a.client_id AND c.deleted_at IS NULL
    WHERE a.id = ${appointmentId} AND a.provider_id = ${providerId} AND a.deleted_at IS NULL
    FOR UPDATE OF a`;
  if (!now) return null;

  const next = { ...now, ...fields };
  const minutes = now.minutes || APPOINTMENT_MINUTES;
  const services = await sql`SELECT id, name FROM provider_services WHERE provider_id = ${providerId}`;
  const serviceOf = (a) => services.find((s) => a.service && normalize(s.name) === normalize(a.service))?.id ?? null;
  const [{ starts_at, ends_at, ahead }] = await sql`
    SELECT s.at AS starts_at, s.at + make_interval(mins => ${minutes}) AS ends_at, s.at > now() AS ahead
    FROM (SELECT (${next.date}::date + ${next.time}::time) AT TIME ZONE ${now.time_zone} AS at) s`;

  let entryId = now.entry_id;
  if (entryId && (!next.time || OFF_CALENDAR.includes(next.status))) {
    await sql`
      UPDATE provider_calendar_entries SET deleted_at = now(), updated_at = now()
      WHERE id = ${entryId} AND provider_id = ${providerId}`;
    entryId = null;
  } else if (entryId) {
    // Notes somebody wrote in the calendar are theirs: only the ones made from this appointment follow it.
    const ours = now.entry_notes === entryNotes(now, now.entry_service);
    const serviceId = serviceOf(next);
    await sql`
      UPDATE provider_calendar_entries
      SET starts_at = ${starts_at}, ends_at = ${ends_at},
          service_id = ${ours ? serviceId : now.entry_service}, notes = ${ours ? entryNotes(next, serviceId) : now.entry_notes},
          updated_at = now()
      WHERE id = ${entryId} AND provider_id = ${providerId}`;
  } else if (ahead && (next.status ?? "scheduled") === "scheduled") {
    const serviceId = serviceOf(next);
    const [entry] = await sql`
      INSERT INTO provider_calendar_entries (provider_id, kind, starts_at, ends_at, client_name, client_email, client_phone,
                                             pet_name, pet_species, service_id, notes, created_by_user_id)
      VALUES (${providerId}, 'appointment', ${starts_at}, ${ends_at}, ${now.client_name?.slice(0, 120) ?? null},
              ${now.client_email}, ${now.client_phone?.slice(0, 40) ?? null}, ${now.pet_name?.slice(0, 80) ?? null},
              ${now.species_key}, ${serviceId}, ${entryNotes(next, serviceId)}, ${userId})
      RETURNING id`;
    entryId = entry.id;
  }

  await sql`
    UPDATE clinic_appointments
    SET appointment_date = ${next.date}, starts_at = ${starts_at}, ends_at = ${ends_at}, status = ${next.status},
        service = ${next.service}, vet_name = ${next.vet_name}, notes = ${next.notes}, calendar_entry_id = ${entryId},
        updated_at = now()
    WHERE id = ${appointmentId} AND provider_id = ${providerId}`;
  return { in_calendar: entryId !== null };
}

async function PATCH(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const userId = await resolveUserId(session.user.id);
    if (userId === null) return Response.json({ error: "User profile not found" }, { status: 404 });
    await requireProviderRole(params.id, userId, ALL_PROVIDER_ROLES);
    const appointmentId = Number(params.appointmentId);
    if (!Number.isInteger(appointmentId) || appointmentId <= 0) return refuse("appointment_not_found");

    const { fields, error } = appointmentFields(await request.json().catch(() => null));
    if (error) return refuse(error);
    const saved = await withSavepoint(() => save({ providerId: Number(params.id), appointmentId, userId, fields }));
    return saved ? Response.json(saved) : refuse("appointment_not_found");
  } catch (error) {
    if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
    if (isMissingClinicTable(error)) return clinicUnavailableResponse();
    console.error("[PATCH /api/providers/[id]/clinic/appointments/[appointmentId]] Error:", error.message);
    return Response.json({ error: "Failed to save the appointment" }, { status: 500 });
  }
}

const wrappedPATCH = withRequestContext(PATCH);
export { wrappedPATCH as PATCH };
