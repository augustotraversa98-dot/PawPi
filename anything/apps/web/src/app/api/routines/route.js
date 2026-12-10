import sql from "@/app/api/utils/sql";
import { recordBehaviour } from "@/app/api/utils/behaviour";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { jsonbWriteValue } from "@/app/api/utils/jsonb";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { recordBusinessEvent } from "@/lib/telemetry/business";
import { keepVetPrescriber, isVetPrescribed } from "@/app/api/utils/carePlans";

// GET - Fetch all routines for the authenticated user
async function GET(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    // PERF (health sweep 2026-12-09): this list is one of the slowest app reads, and its cost is sequential
    // round trips to a database in another region. withRequestContext already resolved the caller's profile id,
    // so resolveUserId reuses it (no second lookup), and the pet access check and the routines read are queued
    // together and awaited TOGETHER (one wait instead of two). The routines read finds the pet's owner itself
    // with the SAME access condition, so it returns nothing when access is denied; the 403 comes from `pets`.
    const ownerUserId = await resolveUserId(session.user.id);

    if (ownerUserId === null) {
      return Response.json(
        { error: "User profile not found" },
        { status: 404 },
      );
    }

    // Get petId from query params if provided
    const { searchParams } = new URL(request.url);
    const petId = searchParams.get("petId");

    let routines;
    if (petId) {
      // Read access: the pet's owner OR an active, unexpired grantee (family AND caregiver can read feeding / meds
      // instructions — owner decision 2, 2026-11-23; 0049's routines_grantee_read already allows it). Editing stays
      // owner-only here (family routine editing is a later step). Routines of a pet are anchored to its owner.
      let pets;
      [pets, routines] = await Promise.all([
        sql`
          SELECT id, owner_user_id FROM pets
          WHERE id = ${petId} AND (owner_user_id = ${ownerUserId} OR app_user_has_pet_access(id))
        `,
        sql`
          SELECT * FROM routines
          WHERE owner_user_id = (
              SELECT owner_user_id FROM pets
              WHERE id = ${petId} AND (owner_user_id = ${ownerUserId} OR app_user_has_pet_access(id))
            )
            AND pet_id = ${petId}
            AND deleted_at IS NULL
          ORDER BY created_at DESC
        `,
      ]);

      if (pets.length === 0) {
        return Response.json(
          { error: "Pet not found or access denied" },
          { status: 403 },
        );
      }
    } else {
      // Get all routines for user (excluding deleted)
      routines = await sql`
        SELECT * FROM routines 
        WHERE owner_user_id = ${ownerUserId}
          AND deleted_at IS NULL
        ORDER BY created_at DESC
      `;
    }

    return Response.json({ routines }, { status: 200 });
  } catch (error) {
    console.error("[routines] Error fetching routines:", error);
    return Response.json(
      { error: "Failed to fetch routines" },
      { status: 500 },
    );
  }
}

// POST - Create a new routine
async function POST(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Get user profile from auth_user_id
    const userProfiles = await sql`
      SELECT id FROM user_profiles WHERE auth_user_id = ${session.user.id}
    `;

    if (userProfiles.length === 0) {
      return Response.json(
        { error: "User profile not found" },
        { status: 404 },
      );
    }

    const ownerUserId = userProfiles[0].id;

    const body = await request.json();
    const {
      petId,
      type,
      isActive,
      title,
      description,
      feedingSchedule,
      walkSchedule,
      medicationDetails,
      photoCheckDetails,
      medicalCareDetails,
      wellnessCheckSchedule,
      vetAppointmentSchedule,
      frequency,
      preferredDay,
      times,
      days,
      notificationEnabled,
      timeSensitive,
      notes,
    } = body;

    if (!petId) {
      return Response.json({ error: "petId is required" }, { status: 400 });
    }

    if (!type) {
      return Response.json(
        { error: "Routine type is required" },
        { status: 400 },
      );
    }

    // The pet's OWNER or an active FAMILY grantee (co-owner) may create routines — owner decision 2 (PR3b); the row is
    // anchored to the pet's owner so the whole household sees it. A caregiver is read-only here.
    const access = await resolvePetLogOwner(ownerUserId, petId);
    if (access.error) {
      return Response.json({ error: "Pet not found or access denied" }, { status: 403 });
    }

    // Create routine
    const result = await sql`
      INSERT INTO routines (
        pet_id,
        owner_user_id,
        routine_type,
        is_active,
        title,
        description,
        feeding_schedule,
        walk_schedule,
        medication_details,
        photo_check_details,
        medical_care_details,
        wellness_check_schedule,
        vet_appointment_schedule,
        frequency,
        preferred_day,
        times,
        days,
        notification_enabled,
        time_sensitive,
        notes
      ) VALUES (
        ${petId},
        ${access.ownerUserId},
        ${type},
        ${isActive ?? true},
        ${title || null},
        ${description || null},
        ${feedingSchedule ? sql.json(jsonbWriteValue(feedingSchedule)) : null},
        ${walkSchedule ? sql.json(jsonbWriteValue(walkSchedule)) : null},
        ${medicationDetails ? sql.json(jsonbWriteValue(medicationDetails)) : null},
        ${photoCheckDetails ? sql.json(jsonbWriteValue(photoCheckDetails)) : null},
        ${medicalCareDetails ? sql.json(jsonbWriteValue(medicalCareDetails)) : null},
        ${wellnessCheckSchedule ? sql.json(jsonbWriteValue(wellnessCheckSchedule)) : null},
        ${vetAppointmentSchedule ? sql.json(jsonbWriteValue(vetAppointmentSchedule)) : null},
        ${frequency || null},
        ${preferredDay || null},
        ${times || null},
        ${days || null},
        ${notificationEnabled ?? true},
        ${timeSensitive ?? true},
        ${notes || null}
      )
      RETURNING *, (SELECT species FROM pets WHERE pets.id = pet_id) AS pet_species
    `;

    recordBusinessEvent("routine_created", "ok", "none", result[0]?.pet_species);
    // Behaviour patterns (0194): one anonymous "reminder created" count per routine kind (feeding, walk, medication…),
    // however it was made; the database skips an owner who turned anonymous insights off.
    await recordBehaviour({
      surface: "reminder",
      action: "created",
      category: typeof type === "string" ? type.toLowerCase() : null,
      input: body?.input,
      platform: body?.platform,
    });
    return Response.json({ routine: result[0] }, { status: 201 });
  } catch (error) {
    console.error("[routines] Error creating routine:", error);
    return Response.json(
      { error: "Failed to create routine" },
      { status: 500 },
    );
  }
}

// PUT - Update an existing routine
async function PUT(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Get user profile from auth_user_id
    const userProfiles = await sql`
      SELECT id FROM user_profiles WHERE auth_user_id = ${session.user.id}
    `;

    if (userProfiles.length === 0) {
      return Response.json(
        { error: "User profile not found" },
        { status: 404 },
      );
    }

    const ownerUserId = userProfiles[0].id;

    const body = await request.json();
    // A text field the client SENT empty is cleared; one it did not send keeps its stored value. (COALESCE alone
    // could never clear: removing a routine's notes saved, then the old notes came back on the next load.)
    const sent = (key) => Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined;
    const notesSent = sent("notes");
    const descriptionSent = sent("description");
    const {
      id,
      petId,
      type,
      isActive,
      title,
      description,
      feedingSchedule,
      walkSchedule,
      medicationDetails,
      photoCheckDetails,
      medicalCareDetails,
      wellnessCheckSchedule,
      vetAppointmentSchedule,
      frequency,
      preferredDay,
      times,
      days,
      notificationEnabled,
      timeSensitive,
      notes,
    } = body;

    if (!id) {
      return Response.json(
        { error: "Routine ID is required" },
        { status: 400 },
      );
    }

    // Verify ownership
    const existingRoutines = await sql`
      SELECT id, owner_user_id, medication_details, title, description, times, frequency, notes FROM routines 
      WHERE id = ${id} AND (owner_user_id = ${ownerUserId} OR app_user_has_pet_family(pet_id))
    `;

    if (existingRoutines.length === 0) {
      return Response.json(
        { error: "Routine not found or access denied" },
        { status: 403 },
      );
    }

    // Moving a routine to ANOTHER pet is only allowed onto a pet the caller owns. Without this check the own-row RLS policy
    // (owner_user_id = me) let an owner re-point their routine at someone else's dog (fixed at the DB level by 0140; this is the
    // API half, so the route is safe before 0140 is applied).
    // (PR3b: a family co-owner may do this too, but only between dogs of the SAME owner, so the row stays anchored to it.)
    const routineOwnerId = existingRoutines[0].owner_user_id;
    if (petId) {
      const target = await sql`
        SELECT id FROM pets
        WHERE id = ${petId} AND owner_user_id = ${routineOwnerId}
          AND (owner_user_id = ${ownerUserId} OR app_user_has_pet_family(id))
      `;
      if (target.length === 0) {
        return Response.json(
          { error: "Pet not found or access denied" },
          { status: 403 },
        );
      }
    }

    // A treatment a vet sent (0177) keeps who prescribed it: the app shows it locked, and an edit can neither change
    // nor drop it (the app rebuilds medication details from the form, which has no field for the link).
    const medicationToWrite = keepVetPrescriber(medicationDetails, existingRoutines[0].medication_details);
    // Tats, Dec 2026: NOTHING of a vet's treatment is the owner's to edit ("the owners should accept/decline only, not
    // edit them, to avoid vets receiving complaints"). The medicine, dose, schedule, dates, instructions and notes stay
    // as the vet sent them; the owner may still pause it and turn its phone alerts on or off.
    const vetLocked = isVetPrescribed(existingRoutines[0].medication_details);
    const stored = existingRoutines[0];
    const v = (incoming, storedValue) => (vetLocked ? storedValue : incoming);

    // Update routine
    const result = await sql`
      UPDATE routines SET
        pet_id = COALESCE(${petId || null}, pet_id),
        routine_type = COALESCE(${type || null}, routine_type),
        is_active = COALESCE(${isActive ?? null}, is_active),
        title = COALESCE(${v(title || null, stored.title)}, title),
        description = CASE WHEN ${descriptionSent && !vetLocked} THEN ${description || null} ELSE description END,
        feeding_schedule = COALESCE(${
          feedingSchedule ? sql.json(jsonbWriteValue(feedingSchedule)) : null
        }, feeding_schedule),
        walk_schedule = COALESCE(${
          walkSchedule ? sql.json(jsonbWriteValue(walkSchedule)) : null
        }, walk_schedule),
        medication_details = COALESCE(${
          medicationToWrite ? sql.json(jsonbWriteValue(medicationToWrite)) : null
        }, medication_details),
        photo_check_details = COALESCE(${
          photoCheckDetails ? sql.json(jsonbWriteValue(photoCheckDetails)) : null
        }, photo_check_details),
        medical_care_details = COALESCE(${
          medicalCareDetails ? sql.json(jsonbWriteValue(medicalCareDetails)) : null
        }, medical_care_details),
        wellness_check_schedule = COALESCE(${
          wellnessCheckSchedule ? sql.json(jsonbWriteValue(wellnessCheckSchedule)) : null
        }, wellness_check_schedule),
        vet_appointment_schedule = COALESCE(${
          vetAppointmentSchedule ? sql.json(jsonbWriteValue(vetAppointmentSchedule)) : null
        }, vet_appointment_schedule),
        frequency = COALESCE(${v(frequency || null, stored.frequency)}, frequency),
        preferred_day = ${preferredDay !== undefined ? preferredDay : null},
        times = COALESCE(${v(times || null, stored.times)}, times),
        days = COALESCE(${days || null}, days),
        notification_enabled = COALESCE(${
          notificationEnabled ?? null
        }, notification_enabled),
        time_sensitive = COALESCE(${timeSensitive ?? null}, time_sensitive),
        notes = CASE WHEN ${notesSent && !vetLocked} THEN ${notes || null} ELSE notes END,
        updated_at = NOW()
      WHERE id = ${id} AND owner_user_id = ${routineOwnerId} AND deleted_at IS NULL
      RETURNING *
    `;

    // Deleted meanwhile (e.g. on another phone): say so instead of answering 200 with no routine, which the app read as
    // a crash ("Cannot read properties of undefined") and a deleted routine was never brought back to life by an edit.
    if (result.length === 0) {
      return Response.json(
        { error: "Routine not found" },
        { status: 404 },
      );
    }

    return Response.json({ routine: result[0] }, { status: 200 });
  } catch (error) {
    console.error("[routines] Error updating routine:", error);
    return Response.json(
      { error: "Failed to update routine" },
      { status: 500 },
    );
  }
}

// DELETE - Soft delete a routine (does not delete past walk history)
async function DELETE(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Get user profile from auth_user_id
    const userProfiles = await sql`
      SELECT id FROM user_profiles WHERE auth_user_id = ${session.user.id}
    `;

    if (userProfiles.length === 0) {
      return Response.json(
        { error: "User profile not found" },
        { status: 404 },
      );
    }

    const ownerUserId = userProfiles[0].id;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");

    if (!id) {
      return Response.json(
        { error: "Routine ID is required" },
        { status: 400 },
      );
    }

    // Soft delete: set deleted_at and is_active = false
    // This preserves past walk logs while removing future reminders
    const result = await sql`
      UPDATE routines 
      SET 
        deleted_at = NOW(),
        is_active = false,
        updated_at = NOW()
      WHERE id = ${id} 
        AND (owner_user_id = ${ownerUserId} OR app_user_has_pet_family(pet_id))
        AND deleted_at IS NULL
      RETURNING id
    `;

    if (result.length === 0) {
      return Response.json(
        { error: "Routine not found or access denied" },
        { status: 403 },
      );
    }

    return Response.json({ success: true }, { status: 200 });
  } catch (error) {
    console.error("[routines] Error deleting routine:", error);
    return Response.json(
      { error: "Failed to delete routine" },
      { status: 500 },
    );
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md). Handler
// bodies are unchanged — only their DB connection is now request-scoped.
const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
const wrappedPUT = withRequestContext(PUT);
const wrappedDELETE = withRequestContext(DELETE);
export { wrappedGET as GET, wrappedPOST as POST, wrappedPUT as PUT, wrappedDELETE as DELETE };
