import { normalizeWeightUnit, withNormalizedWeightUnit } from "@/app/api/utils/weightUnitAlias";
import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { recordBusinessEvent } from "@/lib/telemetry/business";
import { withLoggedByNames } from "@/app/api/utils/loggedBy";
import { invalidWeightResponse } from "@/app/api/utils/invalidNumber";
import { readClientWeight } from "@/lib/decimal";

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
    const limit = parseInt(searchParams.get("limit") || "20");
    // (AUDIT A-30) Optional lower time bound for the overdue derivation.
    const since = searchParams.get("since");

    if (!petId || !Number.isInteger(parseInt(petId))) {
      return Response.json({ error: "petId is required" }, { status: 400 });
    }

    const sinceClause = since ? sql`AND logged_at >= ${since}` : sql``;
    const logs = await sql`
      SELECT * FROM health_weight_logs
      WHERE pet_id = ${parseInt(petId)} AND owner_user_id = (SELECT p.owner_user_id FROM pets p WHERE p.id = ${parseInt(petId)} AND (p.owner_user_id = ${userProfileId} OR app_user_has_pet_access(p.id)))
        ${sinceClause}
      ORDER BY logged_at DESC
      LIMIT ${limit}
    `;

    return Response.json({ logs: await withLoggedByNames(withNormalizedWeightUnit(logs)) });
  } catch (error) {
    console.error("Error fetching weight logs:", error);
    return Response.json(
      { error: "Failed to fetch weight logs" },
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
    const { petId, weight, weightUnit, bodyShapeEstimate, photoUrl, notes } =
      body;

    if (
      !petId ||
      !Number.isInteger(parseInt(petId)) ||
      weight === undefined ||
      weight === null
    ) {
      return Response.json(
        { error: "petId and weight are required" },
        { status: 400 },
      );
    }

    // Builds already installed may send the typed text ("12,5"); parseFloat would store 12, or NaN for blank text.
    const typed = readClientWeight(weight, weightUnit);
    if (typed.invalid || typed.value === null) {
      return invalidWeightResponse(request, weightUnit);
    }

    // FF2: owner OR accepted FAMILY caregiver may log (0049); the write anchors to
    // the pet's OWNER. Also the ownership gate — a caller cannot write a log against
    // a pet they neither own nor were granted family access to.
    const access = await resolvePetLogOwner(userProfileId, parseInt(petId), { allowCaregiver: true, logTable: "health_weight_logs" });
    if (access.error) {
      return Response.json(
        { error: access.error, ...(access.code ? { code: access.code } : {}) },
        { status: access.status },
      );
    }
    const ownerUserId = access.ownerUserId;

    const result = await sql`
      INSERT INTO health_weight_logs (
        pet_id, owner_user_id, weight, weight_unit,
        body_shape_estimate, photo_url, notes
      ) VALUES (
        ${parseInt(petId)},
        ${ownerUserId},
        ${typed.value},
        ${normalizeWeightUnit(weightUnit) || "lbs"},
        ${bodyShapeEstimate || null},
        ${photoUrl || null},
        ${notes || null}
      )
      RETURNING *, (SELECT species FROM pets WHERE pets.id = pet_id) AS pet_species
    `;

    recordBusinessEvent("health_log_created", "ok", "none", result[0]?.pet_species);
    return Response.json({ log: result[0] }, { status: 201 });
  } catch (error) {
    console.error("Error creating weight log:", error);
    return Response.json(
      { error: "Failed to create weight log" },
      { status: 500 },
    );
  }
}

// DELETE /api/health/weight-logs?id= — owner removes one of their own weight entries (App Store
// readiness 2.78: completes the previously no-op delete button). Owner-scoped; a non-owner deletes
// ZERO → 404.
async function DELETE(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userProfileRows = await sql`
      SELECT id FROM user_profiles WHERE auth_user_id = ${session.user.id}
    `;
    if (userProfileRows.length === 0) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }
    const userProfileId = userProfileRows[0].id;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) {
      return Response.json({ error: "id is required" }, { status: 400 });
    }

    const deleted = await sql`
      DELETE FROM health_weight_logs
      WHERE id = ${parseInt(id)} AND owner_user_id = ${userProfileId}
      RETURNING id
    `;
    if (deleted.length === 0) {
      return Response.json({ error: "Weight entry not found" }, { status: 404 });
    }
    return Response.json({ ok: true });
  } catch (error) {
    console.error("Error deleting weight log:", error);
    return Response.json({ error: "Failed to delete weight log" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md). Handler
// bodies are unchanged — only their DB connection is now request-scoped.
const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
const wrappedDELETE = withRequestContext(DELETE);
export { wrappedGET as GET, wrappedPOST as POST, wrappedDELETE as DELETE };
