import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { recordBusinessEvent } from "@/lib/telemetry/business";
import { withLoggedByNames } from "@/app/api/utils/loggedBy";
import { readLoggedAt } from "@/app/api/utils/loggedAt";

async function GET(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Get user_profiles.id from auth_users.id
    const userProfileRows = await sql`
      SELECT id FROM user_profiles WHERE auth_user_id = ${session.user.id}
    `;
    if (userProfileRows.length === 0) {
      return Response.json(
        { error: "User profile not found" },
        { status: 404 },
      );
    }
    const userProfileId = userProfileRows[0].id;

    const { searchParams } = new URL(request.url);
    const petId = searchParams.get("petId");
    const limit = parseInt(searchParams.get("limit") || "10");

    if (!petId || !Number.isInteger(parseInt(petId))) {
      return Response.json({ error: "petId is required" }, { status: 400 });
    }

    const logs = await sql`
      SELECT * FROM health_vomit_logs
      WHERE pet_id = ${parseInt(petId)} AND owner_user_id = (SELECT p.owner_user_id FROM pets p WHERE p.id = ${parseInt(petId)} AND (p.owner_user_id = ${userProfileId} OR app_user_has_pet_access(p.id)))
      ORDER BY logged_at DESC
      LIMIT ${limit}
    `;

    return Response.json({ logs: await withLoggedByNames(logs) });
  } catch (error) {
    console.error("Error fetching vomit logs:", error);
    return Response.json(
      { error: "Failed to fetch vomit logs" },
      { status: 500 },
    );
  }
}

async function POST(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Get user_profiles.id from auth_users.id
    const userProfileRows = await sql`
      SELECT id FROM user_profiles WHERE auth_user_id = ${session.user.id}
    `;
    if (userProfileRows.length === 0) {
      return Response.json(
        { error: "User profile not found" },
        { status: 404 },
      );
    }
    const userProfileId = userProfileRows[0].id;

    const body = await request.json();
    const {
      petId,
      numberOfEpisodes,
      appearance,
      relationToFood,
      appetiteAfter,
      energy,
      diarrheaPresent,
      photoUrl,
      notes,
    } = body;

    const when = readLoggedAt(body.loggedAt);
    if (when.error) return Response.json({ error: when.error }, { status: 400 });

    if (!petId || !Number.isInteger(parseInt(petId))) {
      return Response.json({ error: "petId is required" }, { status: 400 });
    }

    // FF2: owner OR accepted FAMILY caregiver may log (0049); the write anchors to
    // the pet's OWNER. Also the ownership gate — a caller cannot write a log against
    // a pet they neither own nor were granted family access to.
    const access = await resolvePetLogOwner(userProfileId, parseInt(petId), { allowCaregiver: true, logTable: "health_vomit_logs" });
    if (access.error) {
      return Response.json(
        { error: access.error, ...(access.code ? { code: access.code } : {}) },
        { status: access.status },
      );
    }
    const ownerUserId = access.ownerUserId;

    const result = await sql`
      INSERT INTO health_vomit_logs (
        pet_id, owner_user_id, number_of_episodes, appearance,
        relation_to_food, appetite_after, energy, diarrhea_present,
        photo_url, notes, logged_at
      ) VALUES (
        ${parseInt(petId)},
        ${ownerUserId},
        ${numberOfEpisodes || 1},
        ${appearance || null},
        ${relationToFood || null},
        ${appetiteAfter || null},
        ${energy || null},
        ${diarrheaPresent || false},
        ${photoUrl || null},
        ${notes || null},
        COALESCE(${when.value}::timestamptz, now())
      )
      RETURNING *, (SELECT species FROM pets WHERE pets.id = pet_id) AS pet_species
    `;

    recordBusinessEvent("health_log_created", "ok", "none", result[0]?.pet_species);
    return Response.json({ log: result[0] }, { status: 201 });
  } catch (error) {
    console.error("Error creating vomit log:", error);
    return Response.json(
      { error: "Failed to create vomit log" },
      { status: 500 },
    );
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md). Handler
// bodies are unchanged — only their DB connection is now request-scoped.
const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
export { wrappedGET as GET, wrappedPOST as POST };
