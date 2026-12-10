import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { patchLogNote } from "@/app/api/utils/logNote";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { recordBusinessEvent } from "@/lib/telemetry/business";
import { withLoggedByNames } from "@/app/api/utils/loggedBy";
import { readLoggedAt } from "@/app/api/utils/loggedAt";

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

    const callerId = userProfiles[0].id;

    const body = await request.json();
    const {
      petId,
      mealType,
      foodName,
      amount,
      appetite,
      finishedMeal,
      waterIntake,
      vomitingOrReaction,
      notes,
    } = body;

    const when = readLoggedAt(body.loggedAt);
    if (when.error) return Response.json({ error: when.error }, { status: 400 });

    if (!petId) {
      return Response.json({ error: "petId is required" }, { status: 400 });
    }

    // FF2: owner OR accepted FAMILY caregiver may log (0049); the write anchors to the pet's OWNER.
    const access = await resolvePetLogOwner(callerId, petId, { allowCaregiver: true, logTable: "health_food_logs" });
    if (access.error) {
      return Response.json(
        { error: access.error, ...(access.code ? { code: access.code } : {}) },
        { status: access.status },
      );
    }
    const ownerUserId = access.ownerUserId;

    const result = await sql`
      INSERT INTO health_food_logs (
        pet_id,
        owner_user_id,
        meal_type,
        food_name,
        amount,
        appetite,
        finished_meal,
        water_intake,
        vomiting_or_reaction,
        notes,
        logged_at
      ) VALUES (
        ${petId},
        ${ownerUserId},
        ${mealType || null},
        ${foodName || null},
        ${amount || null},
        ${appetite || null},
        ${finishedMeal || false},
        ${waterIntake || null},
        ${vomitingOrReaction || false},
        ${notes || null},
        COALESCE(${when.value}::timestamptz, now())
      )
      RETURNING *, (SELECT species FROM pets WHERE pets.id = pet_id) AS pet_species
    `;

    recordBusinessEvent("health_log_created", "ok", "none", result[0]?.pet_species);
    return Response.json({ log: result[0] }, { status: 201 });
  } catch (error) {
    console.error("[health/food-logs] Error creating log:", error);
    return Response.json(
      { error: "Failed to create food log" },
      { status: 500 },
    );
  }
}

async function GET(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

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
    const petId = searchParams.get("petId");
    const limit = parseInt(searchParams.get("limit") || "50");

    let logs;
    if (petId) {
      logs = await sql`
        SELECT * FROM health_food_logs
        WHERE pet_id = ${petId} AND owner_user_id = (SELECT p.owner_user_id FROM pets p WHERE p.id = ${petId} AND (p.owner_user_id = ${ownerUserId} OR app_user_has_pet_access(p.id)))
        ORDER BY logged_at DESC
        LIMIT ${limit}
      `;
    } else {
      logs = await sql`
        SELECT * FROM health_food_logs
        WHERE owner_user_id = ${ownerUserId}
        ORDER BY logged_at DESC
        LIMIT ${limit}
      `;
    }

    return Response.json({ logs: await withLoggedByNames(logs) }, { status: 200 });
  } catch (error) {
    console.error("[health/food-logs] Error fetching logs:", error);
    return Response.json(
      { error: "Failed to fetch food logs" },
      { status: 500 },
    );
  }
}

// PATCH ?id= - add, edit or clear the note on a logged meal ({ notes }; owner or family). See utils/logNote.js.
async function PATCH(request) {
  try {
    return await patchLogNote(request, "health_food_logs");
  } catch (error) {
    console.error("[health/food-logs] Error editing note:", error);
    return Response.json({ error: "Failed to edit note" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md). Handler
// bodies are unchanged — only their DB connection is now request-scoped.
const wrappedPOST = withRequestContext(POST);
const wrappedGET = withRequestContext(GET);
const wrappedPATCH = withRequestContext(PATCH);
export { wrappedPOST as POST, wrappedGET as GET, wrappedPATCH as PATCH };
