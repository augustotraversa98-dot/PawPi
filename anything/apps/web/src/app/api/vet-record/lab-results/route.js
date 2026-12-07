import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { dateOrNull, editId, errorResponse, gateRecordEdit, textOrNull } from "@/app/api/utils/recordEdit";
import { presentSharedRow } from "@/app/api/utils/sharedWrites";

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

    const labResults = await sql`
      SELECT l.*, COALESCE(NULLIF(BTRIM(up.full_name), ''), CASE WHEN l.created_by_role = 'editor' AND l.created_by_user_id IS NULL THEN 'Former member' END) AS created_by_name,
        NULLIF(BTRIM(ub.full_name), '') AS updated_by_name,
        ap.name AS added_by_provider_name, o.preferred_locale AS owner_locale
      FROM pet_lab_results l
      LEFT JOIN user_profiles up ON up.id = l.created_by_user_id
      LEFT JOIN user_profiles ub ON ub.id = (to_jsonb(l) ->> 'updated_by_user_id')::int
      LEFT JOIN user_profiles o ON o.id = l.owner_user_id
      LEFT JOIN providers ap ON ap.id = (to_jsonb(l) ->> 'added_by_provider_id')::int
      WHERE l.pet_id = ${petId} AND l.owner_user_id = ${gate.ownerUserId}
      ORDER BY l.test_date DESC
    `;

    return Response.json({ labResults: labResults.map(presentSharedRow) });
  } catch (error) {
    console.error("[Vet Record Lab Results] Error:", error);
    return Response.json(
      { error: "Failed to fetch lab results" },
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
    const { petId, testName, testDate, results, orderedBy, notes } = body;

    if (!petId || !testName || !testDate) {
      return Response.json(
        { error: "petId, testName, and testDate are required" },
        { status: 400 },
      );
    }

    const callerId = await resolveUserId(session.user.id);
    const gate = await resolvePetLogOwner(callerId, petId);
    if (gate.error) {
      return Response.json({ error: gate.error }, { status: gate.status });
    }

    const result = await sql`
      INSERT INTO pet_lab_results (
        pet_id, owner_user_id, test_name, test_date, results, ordered_by, notes,
        created_by_user_id, created_by_role
      ) VALUES (
        ${petId}, ${gate.ownerUserId}, ${testName}, ${testDate}, ${results || null},
        ${orderedBy || null}, ${notes || null},
        ${callerId}, ${gate.isOwner ? "owner" : "editor"}
      )
      RETURNING *
    `;

    return Response.json({ labResult: result[0] });
  } catch (error) {
    console.error("[Vet Record Lab Results] Error:", error);
    return Response.json(
      { error: "Failed to create lab result" },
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
      DELETE FROM pet_lab_results
      WHERE id = ${id} AND owner_user_id = ${ownerUserId}
    `;

    return Response.json({ success: true });
  } catch (error) {
    console.error("[Vet Record Lab Results] Error:", error);
    return Response.json(
      { error: "Failed to delete lab result" },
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
    const testName = textOrNull(body.testName);
    if (testName === null) {
      return Response.json({ error: "testName cannot be empty" }, { status: 400 });
    }
    const testDate = dateOrNull(body.testDate);
    if (testDate === null || testDate === false) {
      return Response.json({ error: "testDate must be a date" }, { status: 400 });
    }
    const results = textOrNull(body.results);
    const orderedBy = textOrNull(body.orderedBy);
    const notes = textOrNull(body.notes);

    const callerId = await resolveUserId(session.user.id);
    const [row] = await sql`SELECT r.pet_id, to_jsonb(r) AS j FROM pet_lab_results r WHERE r.id = ${id}`;
    const allowed = await gateRecordEdit(callerId, row);
    if (allowed.error) return errorResponse(allowed);

    const result = await sql`
      UPDATE pet_lab_results SET
        test_name = ${testName === undefined ? sql`test_name` : testName},
        test_date = ${testDate === undefined ? sql`test_date` : testDate},
        results = ${results === undefined ? sql`results` : results},
        ordered_by = ${orderedBy === undefined ? sql`ordered_by` : orderedBy},
        notes = ${notes === undefined ? sql`notes` : notes},
        updated_at = now()
      WHERE id = ${id} AND pet_id = ${row.pet_id} AND owner_user_id = ${allowed.gate.ownerUserId}
      RETURNING *
    `;
    if (result.length === 0) {
      return Response.json({ error: "Record not found" }, { status: 404 });
    }
    return Response.json({ labResult: result[0] });
  } catch (error) {
    console.error("[Vet Record lab-results] PATCH error:", error?.message);
    return Response.json({ error: "Failed to update lab result" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md). Handler
// bodies are unchanged — only their DB connection is now request-scoped.
const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
const wrappedPATCH = withRequestContext(PATCH);
const wrappedDELETE = withRequestContext(DELETE);
export { wrappedGET as GET, wrappedPOST as POST, wrappedPATCH as PATCH, wrappedDELETE as DELETE };
