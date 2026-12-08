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

    const surgeries = await sql`
      SELECT s.*, COALESCE(NULLIF(BTRIM(up.full_name), ''), CASE WHEN s.created_by_role = 'editor' AND s.created_by_user_id IS NULL THEN 'Former member' END) AS created_by_name,
        NULLIF(BTRIM(ub.full_name), '') AS updated_by_name
      FROM pet_surgeries s
      LEFT JOIN user_profiles up ON up.id = s.created_by_user_id
      LEFT JOIN user_profiles ub ON ub.id = (to_jsonb(s) ->> 'updated_by_user_id')::int
      WHERE s.pet_id = ${petId} AND s.owner_user_id = ${gate.ownerUserId}
      ORDER BY s.surgery_date DESC
    `;

    return Response.json({ surgeries });
  } catch (error) {
    console.error("[Vet Record Surgeries] Error:", error);
    return Response.json(
      { error: "Failed to fetch surgeries" },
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
    const {
      petId,
      procedure,
      surgeryDate,
      surgeon,
      clinic,
      complications,
      recovery,
      notes,
    } = body;

    if (!petId || !procedure || !surgeryDate) {
      return Response.json(
        { error: "petId, procedure, and surgeryDate are required" },
        { status: 400 },
      );
    }

    const callerId = await resolveUserId(session.user.id);
    const gate = await resolvePetLogOwner(callerId, petId);
    if (gate.error) {
      return Response.json({ error: gate.error }, { status: gate.status });
    }

    const result = await sql`
      INSERT INTO pet_surgeries (
        pet_id, owner_user_id, procedure, surgery_date, surgeon, clinic,
        complications, recovery, notes, created_by_user_id, created_by_role
      ) VALUES (
        ${petId}, ${gate.ownerUserId}, ${procedure}, ${surgeryDate}, ${surgeon || null},
        ${clinic || null}, ${complications || null}, ${recovery || null}, ${notes || null},
        ${callerId}, ${gate.isOwner ? "owner" : "editor"}
      )
      RETURNING *
    `;

    return Response.json({ surgery: result[0] });
  } catch (error) {
    console.error("[Vet Record Surgeries] Error:", error);
    return Response.json(
      { error: "Failed to create surgery" },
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
      DELETE FROM pet_surgeries
      WHERE id = ${id} AND owner_user_id = ${ownerUserId}
    `;

    return Response.json({ success: true });
  } catch (error) {
    console.error("[Vet Record Surgeries] Error:", error);
    return Response.json(
      { error: "Failed to delete surgery" },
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
    const procedure = textOrNull(body.procedure);
    if (procedure === null) {
      return Response.json({ error: "procedure cannot be empty" }, { status: 400 });
    }
    const surgeryDate = dateOrNull(body.surgeryDate);
    if (surgeryDate === null || surgeryDate === false) {
      return Response.json({ error: "surgeryDate must be a date" }, { status: 400 });
    }
    const surgeon = textOrNull(body.surgeon);
    const clinic = textOrNull(body.clinic);
    const complications = textOrNull(body.complications);
    const recovery = textOrNull(body.recovery);
    const notes = textOrNull(body.notes);

    const callerId = await resolveUserId(session.user.id);
    const [row] = await sql`SELECT r.pet_id, to_jsonb(r) AS j FROM pet_surgeries r WHERE r.id = ${id}`;
    const allowed = await gateRecordEdit(callerId, row);
    if (allowed.error) return errorResponse(allowed);

    const result = await sql`
      UPDATE pet_surgeries SET
        procedure = ${procedure === undefined ? sql`procedure` : procedure},
        surgery_date = ${surgeryDate === undefined ? sql`surgery_date` : surgeryDate},
        surgeon = ${surgeon === undefined ? sql`surgeon` : surgeon},
        clinic = ${clinic === undefined ? sql`clinic` : clinic},
        complications = ${complications === undefined ? sql`complications` : complications},
        recovery = ${recovery === undefined ? sql`recovery` : recovery},
        notes = ${notes === undefined ? sql`notes` : notes},
        updated_at = now()
      WHERE id = ${id} AND pet_id = ${row.pet_id} AND owner_user_id = ${allowed.gate.ownerUserId}
      RETURNING *
    `;
    if (result.length === 0) {
      return Response.json({ error: "Record not found" }, { status: 404 });
    }
    return Response.json({ surgery: result[0] });
  } catch (error) {
    console.error("[Vet Record surgeries] PATCH error:", error?.message);
    return Response.json({ error: "Failed to update surgery" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md). Handler
// bodies are unchanged — only their DB connection is now request-scoped.
const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
const wrappedPATCH = withRequestContext(PATCH);
const wrappedDELETE = withRequestContext(DELETE);
export { wrappedGET as GET, wrappedPOST as POST, wrappedPATCH as PATCH, wrappedDELETE as DELETE };
