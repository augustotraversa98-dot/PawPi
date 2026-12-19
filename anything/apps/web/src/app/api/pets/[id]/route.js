import { readSpecies } from "@/lib/species";
import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import {
  normalizeHandle,
  handleFormatCode,
  takenAmong,
  alternativesFor,
  isHandleUniqueViolation,
} from "@/app/api/utils/petHandle";
import { getCurrentWeight, isStoredWeight, logCurrentWeight } from "@/app/api/utils/petWeight";
import { invalidWeightResponse } from "@/app/api/utils/invalidNumber";
import { readClientWeight } from "@/lib/decimal";
import { planAgeUpdate, presentPet } from "@/app/api/utils/petAge";
import { moderationResponse } from "@/app/api/utils/moderateText";

// 409 for a taken handle: friendly copy plus up to 3 free alternatives (additive for old clients).
async function handleTakenResponse(handle) {
  let alternatives = [];
  try {
    alternatives = await alternativesFor(sql, handle, 3);
  } catch {
    alternatives = [];
  }
  return Response.json(
    {
      error: "That handle was just taken. Pick another one.",
      code: "handle_taken",
      alternatives,
    },
    { status: 409 },
  );
}

// Update a specific pet
async function PATCH(request, { params }) {
  try {

    const session = await auth();

    if (!session?.user?.id) {
      console.error("[PATCH /api/pets/[id]] ERROR: No session or user ID");
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const authUserId = session.user.id;
    const petId = params.id;

    // Get user profile
    const userProfile = await sql`
      SELECT id, auth_user_id 
      FROM user_profiles 
      WHERE auth_user_id = ${authUserId}
      LIMIT 1
    `;

    if (userProfile.length === 0) {
      console.error("[PATCH /api/pets/[id]] ERROR: No user profile found");
      return Response.json(
        { error: "User profile not found" },
        { status: 404 },
      );
    }

    const userId = userProfile[0].id;

    // The pet's OWNER or an active FAMILY grantee (co-owner) may edit the profile (owner decision 2, PR3b; pets_family_update RLS,
    // 0049, and the owner-transfer trigger already allow it). A caregiver gets a 404 here as before. Deleting the pet and managing
    // sharing stay owner-only (no such route for a grantee).
    const existingPet = await sql`
      SELECT * FROM pets 
      WHERE id = ${petId} AND (owner_user_id = ${userId} OR app_user_has_pet_family(id))
      LIMIT 1
    `;

    if (existingPet.length === 0) {
      console.error(
        "[PATCH /api/pets/[id]] ERROR: Pet not found or not owned by user",
      );
      return Response.json({ error: "Pet not found" }, { status: 404 });
    }


    const body = await request.json();

    const {
      name,
      handle,
      avatar_url,
      species: rawSpecies,
      breed,
      age_years,
      age_months,
      gender,
      weight,
      weight_unit,
      birthday,
      adoption_date,
      notes,
      description,
    } = body;

    // Validate required fields
    if (name !== undefined && !name.trim()) {
      console.error("[PATCH /api/pets/[id]] ERROR: Pet name cannot be empty");
      return Response.json({ error: "Pet name is required" }, { status: 400 });
    }

    // description is public (shown on the pet's profile to anyone), unlike notes — moderate it.
    if (description) {
      const blocked = moderationResponse(description);
      if (blocked) return blocked;
    }

    // Handle edit: normalize, validate with the SAME rules as the app, compare case-insensitively
    // (the pet's own current handle is always fine). Taken -> friendly 409 with free alternatives.
    // A blank/null handle means "no change" — a pet is never left without one.
    let nextHandle;
    if (handle !== undefined && handle !== null && String(handle).trim() !== "") {
      nextHandle = normalizeHandle(handle);
      if (nextHandle !== String(existingPet[0].handle || "").toLowerCase()) {
        const reason = handleFormatCode(nextHandle);
        if (reason) {
          return Response.json(
            {
              error: "That handle can't be used. Try a different one.",
              code: "handle_invalid",
              reason,
            },
            { status: 400 },
          );
        }
        const taken = await sql`
          SELECT id FROM pets
          WHERE lower(handle) = ${nextHandle} AND id != ${petId}
          LIMIT 1
        `;
        if (taken.length > 0) {
          return await handleTakenResponse(nextHandle);
        }
      }
    }

    // Weight is a HISTORY, not a single field (see petWeight.js) — a valid
    // numeric weight edit is routed through the shared logCurrentWeight
    // helper (same one Edit Medical Profile uses) instead of writing
    // pets.weight directly, so the two edit screens can't silently diverge
    // again. An explicit null (clearing the field) still falls through to
    // the plain column update below.
    // Builds already installed may send the typed text ("12,5"). An unreadable or implausible value is refused before
    // anything is written, unless it is the stored value sent back unchanged: that never blocks the other fields.
    const unitSent = weight_unit ?? existingPet[0].weight_unit;
    const typedWeight = readClientWeight(weight, unitSent);
    const keepStoredWeight = typedWeight.invalid === true;
    if (keepStoredWeight && !(await isStoredWeight(existingPet[0], weight, unitSent))) {
      return invalidWeightResponse(request, unitSent);
    }
    const numericWeight = typedWeight.value ?? null;
    const loggingWeight = numericWeight !== null;
    // Blank (null or "") clears the columns.
    const writeWeightColumns = !loggingWeight && !keepStoredWeight;

    // Build update fields dynamically (only update provided fields)
    const updates = [];
    const values = [];
    let paramIndex = 1;

    if (name !== undefined) {
      updates.push(`name = $${paramIndex++}`);
      values.push(name);
    }
    if (nextHandle !== undefined) {
      updates.push(`handle = $${paramIndex++}`);
      values.push(nextHandle);
    }
    if (avatar_url !== undefined) {
      updates.push(`avatar_url = $${paramIndex++}`);
      values.push(avatar_url);
    }
    // Species (0178): changing it is allowed (a mistaken tile tap must not strand the owner); the app warns first that
    // care lists will change. Only a non-string is refused; values are normalised to a key.
    const speciesField = readSpecies(rawSpecies);
    if (speciesField.invalid) {
      return Response.json({ error: "Invalid species", code: "species_invalid" }, { status: 400 });
    }
    if (speciesField.value !== undefined) {
      updates.push(`species = $${paramIndex++}`);
      values.push(speciesField.value);
    }
    if (breed !== undefined) {
      updates.push(`breed = $${paramIndex++}`);
      values.push(breed);
    }
    // Birthday and age together: utils/petAge.js decides what an edit means, and the column names come from there.
    const ageWrites = planAgeUpdate(existingPet[0], { birthday, age_years, age_months });
    for (const [column, value] of Object.entries(ageWrites)) {
      updates.push(`${column} = $${paramIndex++}`);
      values.push(value);
    }
    if (gender !== undefined) {
      updates.push(`gender = $${paramIndex++}`);
      values.push(gender);
    }
    if (writeWeightColumns && weight !== undefined) {
      updates.push(`weight = $${paramIndex++}`);
      values.push(null);
    }
    if (writeWeightColumns && weight_unit !== undefined) {
      updates.push(`weight_unit = $${paramIndex++}`);
      values.push(weight_unit);
    }
    if (adoption_date !== undefined) {
      updates.push(`adoption_date = $${paramIndex++}`);
      values.push(adoption_date);
    }
    if (notes !== undefined) {
      updates.push(`notes = $${paramIndex++}`);
      values.push(notes);
    }
    if (description !== undefined) {
      updates.push(`description = $${paramIndex++}`);
      values.push(description || null);
    }

    // Always update updated_at
    updates.push(`updated_at = NOW()`);

    let updatedPet = existingPet[0];

    if (updates.length > 1) {
      // Add petId as the last parameter for WHERE clause
      values.push(petId);

      // Build and execute dynamic UPDATE query
      const updateQuery = `
        UPDATE pets
        SET ${updates.join(", ")}
        WHERE id = $${paramIndex}
        RETURNING *
      `;

      let result;
      try {
        // Savepoint so a same-handle race is a handled 409, not an aborted transaction.
        result = await withSavepoint(() => sql.unsafe(updateQuery, values));
      } catch (updateError) {
        if (isHandleUniqueViolation(updateError)) {
          return await handleTakenResponse(nextHandle);
        }
        throw updateError;
      }
      updatedPet = result[0];
    }

    if (loggingWeight) {
      const unitForWeight =
        weight_unit !== undefined ? weight_unit : updatedPet.weight_unit;
      // Weigh-ins are anchored to the pet's OWNER (the household's shared history), whoever edits.
      await logCurrentWeight(petId, existingPet[0].owner_user_id, numericWeight, unitForWeight);

      // logCurrentWeight just wrote this exact value (either seeded onto
      // pets, or as the newest health_weight_logs row) — it IS the pet's
      // current weight now, no need to re-derive it via getCurrentWeight.
      updatedPet = { ...updatedPet, weight: numericWeight, weight_unit: unitForWeight };
    }

    return Response.json({ pet: presentPet(updatedPet) });
  } catch (error) {
    console.error(
      "[PATCH /api/pets/[id]] ========================================",
    );
    console.error("[PATCH /api/pets/[id]] FATAL ERROR:");
    console.error("[PATCH /api/pets/[id]] Error message:", error.message);
    console.error("[PATCH /api/pets/[id]] Error stack:", error.stack);
    console.error(
      "[PATCH /api/pets/[id]] ========================================",
    );
    return Response.json({ error: "Failed to update pet" }, { status: 500 });
  }
}

// Get a specific pet
async function GET(request, { params }) {
  try {

    const session = await auth();

    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const petId = params.id;
    const authUserId = session.user.id;

    // Get user profile
    const userProfile = await sql`
      SELECT id FROM user_profiles 
      WHERE auth_user_id = ${authUserId}
      LIMIT 1
    `;

    if (userProfile.length === 0) {
      return Response.json(
        { error: "User profile not found" },
        { status: 404 },
      );
    }

    const userId = userProfile[0].id;

    // Get pet: the owner, or any active grantee (family or caregiver — read access, owner decision 2; 0049 pets_grantee_read)
    const pet = await sql`
      SELECT * FROM pets 
      WHERE id = ${petId} AND (owner_user_id = ${userId} OR app_user_has_pet_access(id))
      LIMIT 1
    `;

    if (pet.length === 0) {
      return Response.json({ error: "Pet not found" }, { status: 404 });
    }

    // See pets/route.js — "current weight" prefers the latest
    // health_weight_logs row, falling back to pets.weight/weight_unit only
    // when the pet has zero weigh-ins logged yet.
    const currentWeight = await getCurrentWeight(
      petId,
      pet[0].owner_user_id,
      pet[0].weight,
      pet[0].weight_unit,
    );

    return Response.json({ pet: { ...presentPet(pet[0]), ...currentWeight } });
  } catch (error) {
    console.error("[GET /api/pets/[id]] ERROR:", error);
    return Response.json({ error: "Failed to fetch pet" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md). Handler
// bodies are unchanged — only their DB connection is now request-scoped.
const wrappedPATCH = withRequestContext(PATCH);
const wrappedGET = withRequestContext(GET);
export { wrappedPATCH as PATCH, wrappedGET as GET };
