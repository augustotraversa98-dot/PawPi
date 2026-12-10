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

    // Fetch all counts in parallel
    const [
      allergies,
      conditions,
      medications,
      vaccines,
      upcomingAppointments,
      completedAppointments,
      surgeries,
      labResults,
      documents,
      photoChecks,
      vetNotes,
    ] = await Promise.all([
      // Allergies
      sql`
        SELECT COUNT(*)::int as count 
        FROM pet_allergies 
        WHERE pet_id = ${petId} AND owner_user_id = ${ownerUserId}
      `,
      // Conditions
      sql`
        SELECT COUNT(*)::int as count 
        FROM pet_conditions 
        WHERE pet_id = ${petId} AND owner_user_id = ${ownerUserId}
      `,
      // Current medications: the list the Medications tab shows (pet_medications, active and not removed). This counted
      // doses logged in the last 30 days, which is a different thing, so the badge and the list disagreed.
      // Plus the meds set up as routines (ibuprofen, flea & tick…), which that tab now lists too (vaccines excluded:
      // they have their own history).
      sql`
        SELECT (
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
        )::int AS count
      `,
      // Vaccines — "Vaccination History" reads pet_vaccinations, the vaccination
      // SSOT (0018). This counts vaccination EVENTS/records (provider-administered +
      // owner write-through + backfill), NOT distinct vaccine routine items as the
      // old health_medical_care_logs query did — so a dog vaccinated 3x reads 3, not
      // 1. Intentional semantics change (see PR body), not a regression.
      sql`
        SELECT COUNT(*)::int as count
        FROM pet_vaccinations
        WHERE pet_id = ${petId}
          AND owner_user_id = ${ownerUserId}
          AND deleted_at IS NULL
      `,
      // Appointments split on the VIEWER's local today (utils/ownerLocalDay: Supabase runs in UTC). With CURRENT_DATE,
      // from 21:00 in Argentina (UTC-3) the UTC date is already tomorrow, so today's appointment moved from
      // "Upcoming" to the visit history every evening.
      // Upcoming Appointments
      sql`
        SELECT COUNT(*)::int as count 
        FROM vet_appointments 
        WHERE pet_id = ${petId} 
          AND owner_user_id = ${ownerUserId}
          AND status = 'scheduled'
          AND appointment_date >= (now() AT TIME ZONE COALESCE(
            (SELECT timezone FROM user_profiles WHERE id = ${callerId}), ${OWNER_TZ_DEFAULT}))::date
          AND deleted_at IS NULL
      `,
      // Completed Appointments (vet visit history)
      sql`
        SELECT COUNT(*)::int as count 
        FROM vet_appointments 
        WHERE pet_id = ${petId} 
          AND owner_user_id = ${ownerUserId}
          AND (status = 'completed' OR appointment_date < (now() AT TIME ZONE COALESCE(
            (SELECT timezone FROM user_profiles WHERE id = ${callerId}), ${OWNER_TZ_DEFAULT}))::date)
          AND deleted_at IS NULL
      `,
      // Surgeries
      sql`
        SELECT COUNT(*)::int as count 
        FROM pet_surgeries 
        WHERE pet_id = ${petId} AND owner_user_id = ${ownerUserId}
      `,
      // Lab Results
      sql`
        SELECT COUNT(*)::int as count 
        FROM pet_lab_results 
        WHERE pet_id = ${petId} AND owner_user_id = ${ownerUserId}
      `,
      // Documents
      sql`
        SELECT COUNT(*)::int as count 
        FROM vet_documents 
        WHERE pet_id = ${petId} AND owner_user_id = ${ownerUserId}
      `,
      // Photo Checks
      sql`
        SELECT COUNT(*)::int as count 
        FROM health_photo_checks 
        WHERE pet_id = ${petId} AND owner_user_id = ${ownerUserId}
      `,
      // Vet Notes
      sql`
        SELECT COUNT(*)::int as count 
        FROM vet_notes 
        WHERE pet_id = ${petId} AND owner_user_id = ${ownerUserId}
      `,
    ]);

    return Response.json({
      allergiesCount: allergies[0].count,
      conditionsCount: conditions[0].count,
      medicationsCount: medications[0].count,
      vaccinesCount: vaccines[0].count,
      upcomingAppointmentsCount: upcomingAppointments[0].count,
      completedAppointmentsCount: completedAppointments[0].count,
      surgeriesCount: surgeries[0].count,
      labResultsCount: labResults[0].count,
      documentsCount: documents[0].count,
      photoChecksCount: photoChecks[0].count,
      vetNotesCount: vetNotes[0].count,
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
