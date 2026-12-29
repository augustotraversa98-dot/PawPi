import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { requireProviderRole, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { isMissingClinicTable, searchPattern } from "@/app/api/utils/clinicFile";
import { clinicInvitesUnavailable } from "@/app/api/utils/clinicInvites";

// GET /api/providers/[id]/clinic/invites?q=&missing=1&offset=&limit= — the clinic's clients with their pets and where each
// invitation stands, for the panel's Clients screen. Any active staff. Never carries a link or a code (only hashes exist).
//   state  joined | sent | declined ("not my pet") | expired | none
function limitOf(searchParams) {
  const n = Number(searchParams.get("limit"));
  return Number.isInteger(n) && n > 0 && n <= 200 ? n : 50;
}

async function GET(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const userId = await resolveUserId(session.user.id);
    if (userId === null) return Response.json({ error: "User profile not found" }, { status: 404 });
    await requireProviderRole(params.id, userId, ALL_PROVIDER_ROLES);

    const { searchParams } = new URL(request.url);
    const q = String(searchParams.get("q") ?? "").trim();
    const pattern = q ? searchPattern(q) : null;
    const offset = Math.max(0, Math.min(1_000_000, Number.parseInt(searchParams.get("offset"), 10) || 0));
    const limit = limitOf(searchParams);

    // Independent reads — run together via Promise.all instead of two sequential awaits.
    const [clients, [{ incomplete, clinic_name }]] = await Promise.all([
      withSavepoint(
        () => sql`
        SELECT c.id, c.name, c.email, c.phone, c.doc_number, count(*) OVER ()::int AS total,
          (c.email IS NULL OR c.phone IS NULL OR c.doc_number IS NULL) AS incomplete,
          (SELECT coalesce(jsonb_agg(jsonb_build_object(
                    'id', p.id, 'name', p.name, 'linked', p.pet_id IS NOT NULL, 'deceased', p.deceased_on IS NOT NULL
                  ) ORDER BY p.name, p.id), '[]'::jsonb)
           FROM clinic_patients p WHERE p.client_id = c.id AND p.deleted_at IS NULL) AS pets,
          CASE
            WHEN c.user_id IS NOT NULL THEN 'joined'
            WHEN i.id IS NULL OR (i.revoked_at IS NOT NULL AND i.declined_at IS NULL) OR i.used_at IS NOT NULL THEN 'none'
            WHEN i.declined_at IS NOT NULL THEN 'declined'
            WHEN i.expires_at <= now() THEN 'expired'
            ELSE 'sent' END AS state,
          i.sent_at, i.expires_at,
          -- What there is to remind this client of: their next appointment, and the next dose nobody gave yet.
          (SELECT jsonb_build_object('pet', p.name, 'date', t.date, 'time', t.time)
           FROM clinic_appointments a
           JOIN providers pr ON pr.id = a.provider_id
           LEFT JOIN provider_calendar_entries e ON e.id = a.calendar_entry_id
           LEFT JOIN clinic_patients p ON p.id = a.patient_id
           CROSS JOIN LATERAL (
             SELECT coalesce((coalesce(e.starts_at, a.starts_at) AT TIME ZONE pr.time_zone)::date, a.appointment_date) AS date,
                    to_char(coalesce(e.starts_at, a.starts_at) AT TIME ZONE pr.time_zone, 'HH24:MI') AS time) t
           WHERE a.client_id = c.id AND a.deleted_at IS NULL AND coalesce(a.status, 'scheduled') = 'scheduled'
             AND e.deleted_at IS NULL AND p.deceased_on IS NULL
             AND t.date >= (now() AT TIME ZONE pr.time_zone)::date
           ORDER BY t.date, t.time NULLS LAST LIMIT 1) AS next_visit,
          (SELECT jsonb_build_object('pet', p.name, 'name', d.name, 'date', d.next_due_on)
           FROM clinic_treatments d JOIN clinic_patients p ON p.id = d.patient_id
           WHERE p.client_id = c.id AND p.deleted_at IS NULL AND p.deceased_on IS NULL AND d.deleted_at IS NULL
             AND d.next_due_on >= current_date - 60
             AND NOT EXISTS (SELECT 1 FROM clinic_treatments later
                             WHERE later.patient_id = d.patient_id AND later.deleted_at IS NULL AND later.given_on > d.given_on
                               AND (lower(later.name) = lower(d.name) OR later.vaccine_key = d.vaccine_key))
           ORDER BY d.next_due_on LIMIT 1) AS next_due,
          EXISTS (SELECT 1 FROM clinic_import_rows r
                  WHERE r.clinic_client_id = c.id AND r.issues @> '[{"code":"client_name_only"}]'::jsonb) AS check_pets
        FROM clinic_clients c
        LEFT JOIN LATERAL (
          SELECT * FROM clinic_owner_invites i WHERE i.client_id = c.id ORDER BY i.id DESC LIMIT 1
        ) i ON true
        WHERE c.provider_id = ${params.id} AND c.deleted_at IS NULL
          AND (${pattern}::text IS NULL OR c.name ILIKE ${pattern} OR c.email ILIKE ${pattern} OR c.phone ILIKE ${pattern}
               OR c.doc_number ILIKE ${pattern}
               OR EXISTS (SELECT 1 FROM clinic_patients p
                          WHERE p.client_id = c.id AND p.deleted_at IS NULL AND p.name ILIKE ${pattern}))
          AND (NOT ${searchParams.get("missing") === "1"}::boolean OR c.email IS NULL OR c.phone IS NULL OR c.doc_number IS NULL)
        ORDER BY lower(c.name), c.id
        LIMIT ${limit} OFFSET ${offset}`,
      ),
      sql`
      SELECT count(*)::int AS incomplete, (SELECT name FROM providers WHERE id = ${params.id}) AS clinic_name
      FROM clinic_clients
      WHERE provider_id = ${params.id} AND deleted_at IS NULL AND (email IS NULL OR phone IS NULL OR doc_number IS NULL)`,
    ]);
    const total = clients[0]?.total ?? 0;
    return Response.json({
      clients: clients.map(({ total: _total, ...c }) => c),
      total,
      more: offset + clients.length < total,
      incomplete,
      clinic_name,
    });
  } catch (error) {
    if (error.status === 403) return Response.json({ error: error.message }, { status: 403 });
    if (isMissingClinicTable(error)) return clinicInvitesUnavailable();
    console.error("[GET /api/providers/[id]/clinic/invites] Error:", error.message);
    return Response.json({ error: "Failed to load the client list" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
