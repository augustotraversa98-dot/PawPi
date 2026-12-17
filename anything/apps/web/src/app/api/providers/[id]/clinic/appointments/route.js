import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { date, isMissingClinicTable } from "@/app/api/utils/clinicFile";

// GET /api/providers/[id]/clinic/appointments — the appointments a clinic brought from its previous system (0216), for
// Reservas. Newest first, so the ones to come are always in. Any active staff.
// ?from=&to= (days, `to` excluded) — for the calendar: only the ones of those days that have no entry in it, because they
// are past or the file had no time. A cancelled one is left out, as there.
//
// One that is in the calendar follows it: moved there, it shows the new time; deleted there, it shows as cancelled.
const LIMIT = 5000;

async function GET(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const userId = await resolveUserId(session.user.id);
    if (userId === null) return Response.json({ error: "User profile not found" }, { status: 404 });
    await requireProviderRole(params.id, userId, ALL_PROVIDER_ROLES);

    const { searchParams } = new URL(request.url);
    const from = date(searchParams.get("from"));
    const to = date(searchParams.get("to"));

    const rows = await withSavepoint(
      () => sql`
        SELECT a.id, a.booking_code, a.external_number, a.patient_id, a.client_id, t.starts_at, coalesce(e.ends_at, a.ends_at) AS ends_at,
          coalesce((t.starts_at AT TIME ZONE pr.time_zone)::date, a.appointment_date)::text AS appointment_date,
          to_char(t.starts_at AT TIME ZONE pr.time_zone, 'HH24:MI') AS appointment_time,
          CASE WHEN a.status = 'scheduled' AND e.deleted_at IS NOT NULL THEN 'cancelled' ELSE a.status END AS status,
          a.service, a.vet_name, a.notes, a.created_at, e.id IS NOT NULL AND e.deleted_at IS NULL AS in_calendar,
          p.name AS pet_name, c.name AS owner_name, c.phone AS owner_phone, c.email AS owner_email, c.doc_number AS owner_doc
        FROM clinic_appointments a
        JOIN providers pr ON pr.id = a.provider_id
        LEFT JOIN provider_calendar_entries e ON e.id = a.calendar_entry_id
        CROSS JOIN LATERAL (SELECT coalesce(e.starts_at, a.starts_at) AS starts_at) t
        LEFT JOIN clinic_patients p ON p.id = a.patient_id AND p.deleted_at IS NULL
        LEFT JOIN clinic_clients c ON c.id = a.client_id AND c.deleted_at IS NULL
        WHERE a.provider_id = ${params.id} AND a.deleted_at IS NULL
          AND (${from}::date IS NULL OR ${to}::date IS NULL
               OR (a.appointment_date >= ${from} AND a.appointment_date < ${to} AND e.id IS NULL
                   AND a.status IS DISTINCT FROM 'cancelled'))
        ORDER BY a.appointment_date DESC, a.id DESC
        LIMIT ${LIMIT}`,
    );
    return Response.json({ appointments: rows });
  } catch (error) {
    if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
    // Before the migration there is nothing imported to show: the bookings list stays as it is.
    if (isMissingClinicTable(error)) return Response.json({ appointments: [] });
    console.error("[GET /api/providers/[id]/clinic/appointments] Error:", error.message);
    return Response.json({ error: "Failed to load the appointments" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrapper (docs/rls-hardening.md).
const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
