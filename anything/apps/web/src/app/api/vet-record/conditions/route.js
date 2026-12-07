import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { dateOrNull, editId, errorResponse, gateRecordEdit, textOrNull } from "@/app/api/utils/recordEdit";

// VR-B: owner-OR-family(Editor) gated reads/writes with authorship attribution (0120).
// See vet-record/allergies/route.js for the shared rationale.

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

    const callerId = await resolveUserId(session.user.id);
    const gate = await resolvePetLogOwner(callerId, petId);
    if (gate.error) {
      return Response.json({ error: gate.error }, { status: gate.status });
    }

    const conditions = await sql`
      SELECT c.*, COALESCE(NULLIF(BTRIM(up.full_name), ''), CASE WHEN c.created_by_role = 'editor' AND c.created_by_user_id IS NULL THEN 'Former member' END) AS created_by_name,
        NULLIF(BTRIM(ub.full_name), '') AS updated_by_name
      FROM pet_conditions c
      LEFT JOIN user_profiles up ON up.id = c.created_by_user_id
      LEFT JOIN user_profiles ub ON ub.id = (to_jsonb(c) ->> 'updated_by_user_id')::int
      WHERE c.pet_id = ${petId} AND c.owner_user_id = ${gate.ownerUserId}
      ORDER BY c.created_at DESC
    `;

    return Response.json({ conditions });
  } catch (error) {
    console.error("[Vet Record Conditions] Error:", error);
    return Response.json(
      { error: "Failed to fetch conditions" },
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

    const body = await request.json();
    const { petId, condition, status, diagnosedDate, notes } = body;

    if (!petId || !condition) {
      return Response.json(
        { error: "petId and condition are required" },
        { status: 400 },
      );
    }

    const callerId = await resolveUserId(session.user.id);
    const gate = await resolvePetLogOwner(callerId, petId);
    if (gate.error) {
      return Response.json({ error: gate.error }, { status: gate.status });
    }

    const result = await sql`
      INSERT INTO pet_conditions (
        pet_id, owner_user_id, condition, status, diagnosed_date, notes,
        created_by_user_id, created_by_role
      ) VALUES (
        ${petId}, ${gate.ownerUserId}, ${condition}, ${status || "active"},
        ${diagnosedDate || null}, ${notes || null},
        ${callerId}, ${gate.isOwner ? "owner" : "editor"}
      )
      RETURNING *
    `;

    return Response.json({ condition: result[0] });
  } catch (error) {
    console.error("[Vet Record Conditions] Error:", error);
    return Response.json(
      { error: "Failed to create condition" },
      { status: 500 },
    );
  }
}

async function DELETE(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");
    if (!id) {
      return Response.json({ error: "id is required" }, { status: 400 });
    }

    const ownerUserId = await resolveUserId(session.user.id);
    if (ownerUserId === null) {
      return Response.json(
        { error: "User profile not found" },
        { status: 404 },
      );
    }

    await sql`
      DELETE FROM pet_conditions
      WHERE id = ${id} AND owner_user_id = ${ownerUserId}
    `;

    return Response.json({ success: true });
  } catch (error) {
    console.error("[Vet Record Conditions] Error:", error);
    return Response.json(
      { error: "Failed to delete condition" },
      { status: 500 },
    );
  }
}

// Correct an entry in place (owner or family; not an entry a vet added). Fields left out keep their value. Who edited it
// and when is written by the database (0176), and the change history lists it.
async function PATCH(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = await request.json().catch(() => null);
    const id = editId(body);
    if (!id) {
      return Response.json({ error: "id is required" }, { status: 400 });
    }
    const condition = textOrNull(body.condition);
    if (condition === null) {
      return Response.json({ error: "condition cannot be empty" }, { status: 400 });
    }
    const diagnosedDate = dateOrNull(body.diagnosedDate);
    if (diagnosedDate === false) {
      return Response.json({ error: "diagnosedDate must be a date" }, { status: 400 });
    }
    const status = textOrNull(body.status);
    const notes = textOrNull(body.notes);

    const callerId = await resolveUserId(session.user.id);
    const [row] = await sql`SELECT r.pet_id, to_jsonb(r) AS j FROM pet_conditions r WHERE r.id = ${id}`;
    const allowed = await gateRecordEdit(callerId, row);
    if (allowed.error) return errorResponse(allowed);

    const result = await sql`
      UPDATE pet_conditions SET
        condition = ${condition === undefined ? sql`condition` : condition},
        diagnosed_date = ${diagnosedDate === undefined ? sql`diagnosed_date` : diagnosedDate},
        status = ${status === undefined ? sql`status` : status},
        notes = ${notes === undefined ? sql`notes` : notes},
        updated_at = now()
      WHERE id = ${id} AND pet_id = ${row.pet_id} AND owner_user_id = ${allowed.gate.ownerUserId}
      RETURNING *
    `;
    if (result.length === 0) {
      return Response.json({ error: "Record not found" }, { status: 404 });
    }
    return Response.json({ condition: result[0] });
  } catch (error) {
    console.error("[Vet Record conditions] PATCH error:", error?.message);
    return Response.json({ error: "Failed to update condition" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md). Handler
// bodies are unchanged — only their DB connection is now request-scoped.
const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
const wrappedPATCH = withRequestContext(PATCH);
const wrappedDELETE = withRequestContext(DELETE);
export { wrappedGET as GET, wrappedPOST as POST, wrappedPATCH as PATCH, wrappedDELETE as DELETE };
