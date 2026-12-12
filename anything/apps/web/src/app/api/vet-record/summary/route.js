import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { OWNER_TZ_DEFAULT } from "@/app/api/utils/ownerLocalDay";

async function GET(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const petId = searchParams.get("petId");

    if (!petId) {
      return Response.json({ error: "petId is required" }, { status: 400 });
    }

    // The owner and the pet's family members read the record (the same gate as every list in it). Counts are taken on
    // the owner's rows, which is where a family member's entries are stored too. (This answered 404 to family members,
    // so every count read 0 for them.)
    const callerId = await resolveUserId(session.user.id);
    const gate = await resolvePetLogOwner(callerId, petId);
    if (gate.error) {
      return Response.json({ error: gate.error }, { status: gate.status });
    }
    const ownerUserId = gate.ownerUserId;

    // ONE statement for all 11 counts (Historia clínica speed, Dec 2026). They used to be 11 statements in a
    // Promise.all, but on the request's single connection porsager sends a parameterised statement that the
    // connection has not prepared yet as Parse+Describe, WAITS for the answer, then Bind+Execute, and nothing
    // overlaps (docs/perf-audit-2026-10-23.md §6.1). This route is opened rarely, so its statements were almost
    // always cold: 11 x 2 round trips to sa-east-1 = about 3 s in production, and the whole Vet record screen
    // waits for it. One statement is 1-2 round trips. The SQL of each count is unchanged.
    const [row] = await sql`
      WITH viewer_today AS (
        SELECT (now() AT TIME ZONE COALESCE(
          (SELECT timezone FROM user_profiles WHERE id = ${callerId}), ${OWNER_TZ_DEFAULT}))::date AS d
      )
      SELECT
        -- Allergies
        (SELECT COUNT(*) FROM pet_allergies
          WHERE pet_id = ${petId} AND owner_user_id = ${ownerUserId})::int AS allergies,
        -- Conditions
        (SELECT COUNT(*) FROM pet_conditions
          WHERE pet_id = ${petId} AND owner_user_id = ${ownerUserId})::int AS conditions,
        -- Current medications: the list the Medications tab shows (pet_medications, active and not removed). This counted
        -- doses logged in the last 30 days, which is a different thing, so the badge and the list disagreed.
        -- Plus the meds set up as routines (ibuprofen, flea & tick…), which that tab now lists too (vaccines excluded:
        -- they have their own history).
        (
          (SELECT COUNT(*) FROM pet_medications
            WHERE pet_id = ${petId}
              AND owner_user_id = ${ownerUserId}
              AND status = 'active'
              AND deleted_at IS NULL)
          +
          (SELECT COUNT(*) FROM routines r,
             jsonb_array_elements(
               CASE WHEN jsonb_typeof(r.medical_care_details -> 'medicalCareItems') = 'array'
                    THEN r.medical_care_details -> 'medicalCareItems' ELSE '[]'::jsonb END
             ) AS item
            WHERE r.pet_id = ${petId}
              AND r.owner_user_id = ${ownerUserId}
              AND r.routine_type = 'medical_care'
              AND r.deleted_at IS NULL
              AND COALESCE(item ->> 'type', '') <> 'vaccine'
              AND COALESCE(NULLIF(btrim(item ->> 'name'), ''), NULLIF(btrim(item ->> 'productName'), '')) IS NOT NULL)
        )::int AS medications,
        -- Vaccines — "Vaccination History" reads pet_vaccinations, the vaccination
        -- SSOT (0018). This counts vaccination EVENTS/records (provider-administered +
        -- owner write-through + backfill), NOT distinct vaccine routine items as the
        -- old health_medical_care_logs query did — so a dog vaccinated 3x reads 3, not
        -- 1. Intentional semantics change (see PR body), not a regression.
        (SELECT COUNT(*) FROM pet_vaccinations
          WHERE pet_id = ${petId}
            AND owner_user_id = ${ownerUserId}
            AND deleted_at IS NULL)::int AS vaccines,
        -- Appointments split on the VIEWER's local today (utils/ownerLocalDay: Supabase runs in UTC). With the database date (UTC),
        -- from 21:00 in Argentina (UTC-3) the UTC date is already tomorrow, so today's appointment moved from
        -- "Upcoming" to the visit history every evening.
        -- Upcoming Appointments
        (SELECT COUNT(*) FROM vet_appointments
          WHERE pet_id = ${petId}
            AND owner_user_id = ${ownerUserId}
            AND status = 'scheduled'
            AND appointment_date >= (SELECT d FROM viewer_today)
            AND deleted_at IS NULL)::int AS upcoming_appointments,
        -- Completed Appointments (vet visit history)
        (SELECT COUNT(*) FROM vet_appointments
          WHERE pet_id = ${petId}
            AND owner_user_id = ${ownerUserId}
            AND (status = 'completed' OR appointment_date < (SELECT d FROM viewer_today))
            AND deleted_at IS NULL)::int AS completed_appointments,
        -- Surgeries
        (SELECT COUNT(*) FROM pet_surgeries
          WHERE pet_id = ${petId} AND owner_user_id = ${ownerUserId})::int AS surgeries,
        -- Lab Results
        (SELECT COUNT(*) FROM pet_lab_results
          WHERE pet_id = ${petId} AND owner_user_id = ${ownerUserId})::int AS lab_results,
        -- Documents
        (SELECT COUNT(*) FROM vet_documents
          WHERE pet_id = ${petId} AND owner_user_id = ${ownerUserId})::int AS documents,
        -- Photo Checks
        (SELECT COUNT(*) FROM health_photo_checks
          WHERE pet_id = ${petId} AND owner_user_id = ${ownerUserId})::int AS photo_checks,
        -- Vet Notes
        (SELECT COUNT(*) FROM vet_notes
          WHERE pet_id = ${petId} AND owner_user_id = ${ownerUserId})::int AS vet_notes
    `;

    return Response.json({
      allergiesCount: row?.allergies ?? 0,
      conditionsCount: row?.conditions ?? 0,
      medicationsCount: row?.medications ?? 0,
      vaccinesCount: row?.vaccines ?? 0,
      upcomingAppointmentsCount: row?.upcoming_appointments ?? 0,
      completedAppointmentsCount: row?.completed_appointments ?? 0,
      surgeriesCount: row?.surgeries ?? 0,
      labResultsCount: row?.lab_results ?? 0,
      documentsCount: row?.documents ?? 0,
      photoChecksCount: row?.photo_checks ?? 0,
      vetNotesCount: row?.vet_notes ?? 0,
    });
  } catch (error) {
    console.error("[Vet Record Summary] Error:", error);
    return Response.json(
      { error: "Failed to fetch vet record summary" },
      { status: 500 },
    );
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md). Handler
// bodies are unchanged — only their DB connection is now request-scoped.
const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
