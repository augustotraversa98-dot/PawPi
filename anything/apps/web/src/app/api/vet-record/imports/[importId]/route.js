import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";

// One parked proposal (migration 0220).
//   GET   — the proposal itself, to open the review sheet on it.
//   PATCH { status: 'applied' | 'dismissed' } — the owner went through it, or said no thanks.
//
// Both are scoped to the caller's own inbox row, in the WHERE clause as well as under RLS. PATCH never touches a
// medical record: what the owner accepted was already written by the review sheet through the existing VR-B add
// routes. This only takes the row out of the inbox, and `applied` is deliberately not a claim that every proposed
// row was added — the owner skips what they like.
const REVIEWED = new Set(["applied", "dismissed"]);

async function callerOrResponse() {
  const session = await auth();
  if (!session?.user?.id) {
    return { response: Response.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const callerId = await resolveUserId(session.user.id);
  if (callerId === null) {
    return { response: Response.json({ error: "User profile not found" }, { status: 404 }) };
  }
  return { callerId };
}

async function GET(_request, { params }) {
  try {
    const a = await callerOrResponse();
    if (a.response) return a.response;
    const [record] = await sql`
      SELECT i.id, i.pet_id, i.source, i.filename, i.document_id, i.proposal, i.doc_type, i.record_count,
        i.status, i.error, i.created_at, i.reviewed_at, p.name AS pet_name
      FROM pet_record_imports i
      LEFT JOIN pets p ON p.id = i.pet_id
      WHERE i.id = ${params.importId} AND i.owner_user_id = ${a.callerId}
    `;
    if (!record) return Response.json({ error: "Not found" }, { status: 404 });
    return Response.json({ import: record });
  } catch (error) {
    console.error("[GET /api/vet-record/imports/[importId]] Error:", error?.message);
    return Response.json({ error: "Failed to load the document" }, { status: 500 });
  }
}

async function PATCH(request, { params }) {
  try {
    const a = await callerOrResponse();
    if (a.response) return a.response;
    const body = await request.json().catch(() => ({}));
    const status = typeof body?.status === "string" ? body.status : "";
    if (!REVIEWED.has(status)) {
      return Response.json({ error: "status must be applied or dismissed" }, { status: 400 });
    }
    const [record] = await sql`
      UPDATE pet_record_imports
      SET status = ${status}, reviewed_at = now()
      WHERE id = ${params.importId} AND owner_user_id = ${a.callerId} AND status = 'review'
      RETURNING id, pet_id, status, reviewed_at
    `;
    if (!record) return Response.json({ error: "Not found" }, { status: 404 });
    return Response.json({ import: record });
  } catch (error) {
    console.error("[PATCH /api/vet-record/imports/[importId]] Error:", error?.message);
    return Response.json({ error: "Failed to update the document" }, { status: 500 });
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedGET = withRequestContext(GET);
const wrappedPATCH = withRequestContext(PATCH);
export { wrappedGET as GET, wrappedPATCH as PATCH };
