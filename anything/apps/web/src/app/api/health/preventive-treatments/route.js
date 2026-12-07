import sql from "@/app/api/utils/sql";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { recordBusinessEvent } from "@/lib/telemetry/business";

// NR4 — owner-scoped CRUD for a pet's preventive treatments (pet_preventive_treatments,
// 0117): flea/tick/heartworm prevention, dewormers, supplements. Own-row RLS enforces
// isolation; every handler also filters WHERE owner_user_id = the caller.

async function GET(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const ownerUserId = await resolveUserId(session.user.id);
    if (ownerUserId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }

    const { searchParams } = new URL(request.url);
    const petId = searchParams.get("petId");
    if (!petId) {
      return Response.json({ error: "petId is required" }, { status: 400 });
    }

    const treatments = await sql`
      SELECT * FROM pet_preventive_treatments
      WHERE pet_id = ${parseInt(petId)}
        AND owner_user_id = (SELECT p.owner_user_id FROM pets p WHERE p.id = ${parseInt(petId)} AND (p.owner_user_id = ${ownerUserId} OR app_user_has_pet_access(p.id)))
        AND deleted_at IS NULL
      ORDER BY next_due ASC NULLS LAST, created_at DESC
    `;
    return Response.json({ treatments });
  } catch (error) {
    console.error("[GET /api/health/preventive-treatments] Error:", error?.message);
    return Response.json({ error: "Failed to fetch preventive treatments" }, { status: 500 });
  }
}

async function POST(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const ownerUserId = await resolveUserId(session.user.id);
    if (ownerUserId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }

    const body = await request.json();
    const { petId, productName, treatmentType, frequency, lastGiven, nextDue, notes, reminderEnabled } = body;
    if (!petId) {
      return Response.json({ error: "petId is required" }, { status: 400 });
    }
    if (!productName || !productName.trim()) {
      return Response.json({ error: "productName is required" }, { status: 400 });
    }

    // The pet's OWNER or an active FAMILY grantee (co-owner) may add this (owner decision 2, PR3b). Family needs the pet_preventive_treatments_family_all
    // policy (0141) — absent => friendly 403. The row is anchored to the pet's OWNER.
    const access = await resolvePetLogOwner(ownerUserId, petId, {
      familyPolicy: { table: "pet_preventive_treatments", policy: "pet_preventive_treatments_family_all" },
    });
    if (access.error) {
      return access.code
        ? Response.json({ error: access.error, code: access.code }, { status: access.status })
        : Response.json({ error: "Pet not found" }, { status: 404 });
    }

    const rows = await sql`
      INSERT INTO pet_preventive_treatments
        (pet_id, owner_user_id, product_name, treatment_type, frequency, last_given, next_due, notes, reminder_enabled)
      VALUES (
        ${petId}, ${access.ownerUserId}, ${productName.trim()},
        ${treatmentType || null}, ${frequency || null},
        ${lastGiven || null}, ${nextDue || null}, ${notes || null}, ${reminderEnabled || false}
      )
      RETURNING *, (SELECT species FROM pets WHERE pets.id = pet_id) AS pet_species
    `;
    recordBusinessEvent("health_log_created", "ok", "none", rows[0]?.pet_species);
    return Response.json({ treatment: rows[0] }, { status: 201 });
  } catch (error) {
    console.error("[POST /api/health/preventive-treatments] Error:", error?.message);
    return Response.json({ error: "Failed to create preventive treatment" }, { status: 500 });
  }
}

async function PATCH(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const ownerUserId = await resolveUserId(session.user.id);
    if (ownerUserId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }

    const body = await request.json();
    const { id, productName, treatmentType, frequency, lastGiven, nextDue, notes, reminderEnabled } = body;
    if (!id) {
      return Response.json({ error: "id is required" }, { status: 400 });
    }

    const rows = await sql`
      UPDATE pet_preventive_treatments SET
        product_name     = COALESCE(${productName ?? null}, product_name),
        treatment_type   = ${treatmentType !== undefined ? treatmentType || null : sql`treatment_type`},
        frequency        = ${frequency !== undefined ? frequency || null : sql`frequency`},
        last_given       = ${lastGiven !== undefined ? lastGiven || null : sql`last_given`},
        next_due         = ${nextDue !== undefined ? nextDue || null : sql`next_due`},
        notes            = ${notes !== undefined ? notes || null : sql`notes`},
        reminder_enabled = COALESCE(${reminderEnabled ?? null}, reminder_enabled),
        updated_at       = now()
      WHERE id = ${id} AND (owner_user_id = ${ownerUserId} OR app_user_has_pet_family(pet_id)) AND deleted_at IS NULL
      RETURNING *
    `;
    if (rows.length === 0) {
      return Response.json({ error: "Preventive treatment not found" }, { status: 404 });
    }
    return Response.json({ treatment: rows[0] });
  } catch (error) {
    console.error("[PATCH /api/health/preventive-treatments] Error:", error?.message);
    return Response.json({ error: "Failed to update preventive treatment" }, { status: 500 });
  }
}

async function DELETE(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const ownerUserId = await resolveUserId(session.user.id);
    if (ownerUserId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) {
      return Response.json({ error: "id is required" }, { status: 400 });
    }

    const rows = await sql`
      UPDATE pet_preventive_treatments SET deleted_at = now()
      WHERE id = ${parseInt(id)} AND (owner_user_id = ${ownerUserId} OR app_user_has_pet_family(pet_id)) AND deleted_at IS NULL
      RETURNING id
    `;
    if (rows.length === 0) {
      return Response.json({ error: "Preventive treatment not found" }, { status: 404 });
    }
    return Response.json({ ok: true });
  } catch (error) {
    console.error("[DELETE /api/health/preventive-treatments] Error:", error?.message);
    return Response.json({ error: "Failed to delete preventive treatment" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
const wrappedPATCH = withRequestContext(PATCH);
const wrappedDELETE = withRequestContext(DELETE);
export {
  wrappedGET as GET,
  wrappedPOST as POST,
  wrappedPATCH as PATCH,
  wrappedDELETE as DELETE,
};
