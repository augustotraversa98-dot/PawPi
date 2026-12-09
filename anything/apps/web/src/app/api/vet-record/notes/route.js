import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { dateOrNull, editId, errorResponse, gateRecordEdit, textOrNull } from "@/app/api/utils/recordEdit";
import { presentVetNote } from "@/app/api/utils/recordLink";
import { presentSharedRow } from "@/app/api/utils/sharedWrites";

// VR-B: owner-OR-family(Editor) gated reads/writes with authorship attribution (0120).
// vet_notes gained a family policy in 0120 so an Editor can append a clinical note too.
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

    const notes = await sql`
      SELECT n.*, COALESCE(NULLIF(BTRIM(up.full_name), ''), CASE WHEN n.created_by_role = 'editor' AND n.created_by_user_id IS NULL THEN 'Former member' END) AS created_by_name,
        NULLIF(BTRIM(ub.full_name), '') AS updated_by_name,
        ap.name AS added_by_provider_name
      FROM vet_notes n
      LEFT JOIN user_profiles up ON up.id = n.created_by_user_id
      LEFT JOIN user_profiles ub ON ub.id = (to_jsonb(n) ->> 'updated_by_user_id')::int
      LEFT JOIN providers ap ON ap.id = (to_jsonb(n) ->> 'added_by_provider_id')::int
      WHERE n.pet_id = ${petId} AND n.owner_user_id = ${gate.ownerUserId}
      ORDER BY n.note_date DESC
    `;

    // A note added through a record link is never shown as the owner's (utils/recordLink); one a business added is
    // named after the business.
    return Response.json({
      notes: notes.map((n) => (n.via_record_link ? presentVetNote(n) : presentSharedRow(n))),
    });
  } catch (error) {
    console.error("[Vet Record Notes] Error:", error);
    return Response.json({ error: "Failed to fetch notes" }, { status: 500 });
  }
}

async function POST(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const { petId, vetName, noteDate, note, appointmentId } = body;

    if (!petId || !noteDate || !note) {
      return Response.json(
        { error: "petId, noteDate, and note are required" },
        { status: 400 },
      );
    }

    const callerId = await resolveUserId(session.user.id);
    const gate = await resolvePetLogOwner(callerId, petId);
    if (gate.error) {
      return Response.json({ error: gate.error }, { status: gate.status });
    }

    const result = await sql`
      INSERT INTO vet_notes (
        pet_id, owner_user_id, vet_name, note_date, note, appointment_id,
        created_by_user_id, created_by_role
      ) VALUES (
        ${petId}, ${gate.ownerUserId}, ${vetName || null}, ${noteDate}, ${note},
        ${appointmentId || null},
        ${callerId}, ${gate.isOwner ? "owner" : "editor"}
      )
      RETURNING *
    `;

    return Response.json({ note: result[0] });
  } catch (error) {
    console.error("[Vet Record Notes] Error:", error);
    return Response.json({ error: "Failed to create note" }, { status: 500 });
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
      DELETE FROM vet_notes
      WHERE id = ${id} AND owner_user_id = ${ownerUserId}
    `;

    return Response.json({ success: true });
  } catch (error) {
    console.error("[Vet Record Notes] Error:", error);
    return Response.json({ error: "Failed to delete note" }, { status: 500 });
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
    const note = textOrNull(body.note);
    if (note === null) {
      return Response.json({ error: "note cannot be empty" }, { status: 400 });
    }
    const noteDate = dateOrNull(body.noteDate);
    if (noteDate === null || noteDate === false) {
      return Response.json({ error: "noteDate must be a date" }, { status: 400 });
    }

    const callerId = await resolveUserId(session.user.id);
    const [row] = await sql`SELECT r.pet_id, to_jsonb(r) AS j FROM vet_notes r WHERE r.id = ${id}`;
    const allowed = await gateRecordEdit(callerId, row);
    if (allowed.error) return errorResponse(allowed);
    // A note written by a clinic before 0160 carries only the clinic's name (vet_name): it is the vet's as well.
    if (row.j?.vet_name != null && String(row.j.vet_name).trim() !== "") {
      return errorResponse({ error: "This entry was added by a vet. Only they can correct it.", status: 409, code: "vet_entry" });
    }

    const result = await sql`
      UPDATE vet_notes SET
        note = ${note === undefined ? sql`note` : note},
        note_date = ${noteDate === undefined ? sql`note_date` : noteDate},
        updated_at = now()
      WHERE id = ${id} AND pet_id = ${row.pet_id} AND owner_user_id = ${allowed.gate.ownerUserId}
      RETURNING *
    `;
    if (result.length === 0) {
      return Response.json({ error: "Record not found" }, { status: 404 });
    }
    return Response.json({ note: result[0] });
  } catch (error) {
    console.error("[Vet Record notes] PATCH error:", error?.message);
    return Response.json({ error: "Failed to update note" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md). Handler
// bodies are unchanged — only their DB connection is now request-scoped.
const wrappedGET = withRequestContext(GET);
const wrappedPOST = withRequestContext(POST);
const wrappedPATCH = withRequestContext(PATCH);
const wrappedDELETE = withRequestContext(DELETE);
export { wrappedGET as GET, wrappedPOST as POST, wrappedPATCH as PATCH, wrappedDELETE as DELETE };
