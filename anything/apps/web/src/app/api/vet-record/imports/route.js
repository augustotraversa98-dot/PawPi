import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { extractPetRecordsFromDocument } from "@/app/api/utils/enrichment/petRecords";
import { EnrichmentNotConfiguredError } from "@/app/api/utils/enrichment/config";
import { prepareDocumentRead } from "@/app/api/utils/petDocumentRead";
import { safeNotifyIsolated } from "@/app/api/utils/notify";
import { countRecords, importReadyBody } from "@/app/api/utils/recordImports";

// The owner's RECORD INBOX (migration 0220).
//   GET  — what is waiting for this owner, newest first: proposals to review, and documents that arrived by mail
//          and have not been read yet (status pending — see 0220 on why reading waits for a person).
//   POST { petId, documentId | url, filename, mimeType, aiConsent } — read a stored document and PARK what it found
//     for the owner to review whenever they like. Answers 201 { import }.
//
// WHY this exists next to /documents/extract, which reads the same file with the same gate: /extract hands the
// proposal straight back to the sheet that asked for it, so it only works while the owner is standing there watching
// one file go through. Parking it is what lets an owner pick a STACK of old records and get through them later, and
// it is the only way mail can work at all — a vet's attachment arrives when nobody is looking.
//
// NOTHING HERE WRITES A MEDICAL RECORD. A parked proposal is a transcription waiting for a person: applying it is
// still the review sheet calling the existing VR-B add routes, so the owner-OR-Editor gate and 0120 attribution
// apply there exactly as before. The stored file stays in Documents, downloadable, whatever the owner decides.
//
// Reading happens OUTSIDE the request transaction (it fetches a file and makes a vision call that can take tens of
// seconds); only the insert is inside one. Same split, same reason, as /extract.

async function listFor(ownerUserId) {
  return sql`
    SELECT i.id, i.pet_id, i.source, i.filename, i.source_detail, i.document_id, i.doc_type, i.record_count,
      i.status, i.error, i.created_at, i.reviewed_at, p.name AS pet_name
    FROM pet_record_imports i
    LEFT JOIN pets p ON p.id = i.pet_id
    WHERE i.owner_user_id = ${ownerUserId} AND i.status IN ('pending', 'review')
    ORDER BY i.created_at DESC
    LIMIT 50
  `;
}

async function GET() {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const callerId = await resolveUserId(session.user.id);
    if (callerId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }
    // The inbox is the caller's own: a family Editor reviews what THEY put in, not what the owner did.
    const imports = await listFor(callerId);
    return Response.json({ imports });
  } catch (error) {
    console.error("[GET /api/vet-record/imports] Error:", error?.message);
    return Response.json({ error: "Failed to load the documents waiting for review" }, { status: 500 });
  }
}

const prepare = withRequestContext(async (request, { body }) => prepareDocumentRead(request, body));

const store = withRequestContext(async (_request, { row }) => {
  const created = await sql`
    INSERT INTO pet_record_imports (
      owner_user_id, pet_id, source, filename, document_id, proposal, doc_type, record_count, status
    ) VALUES (
      ${row.ownerUserId}, ${row.petId}, 'upload', ${row.filename}, ${row.documentId},
      (${JSON.stringify(row.proposal)}::text)::jsonb, ${row.docType}, ${row.recordCount}, ${row.status}
    )
    RETURNING id, pet_id, source, filename, document_id, doc_type, record_count, status, created_at
  `;
  const record = created[0];

  // Tell the owner there is something to look at — actor null, not the caller, so the bell still rings for a person
  // reviewing their own stack later (safeNotifyIsolated drops a notification whose actor is its recipient).
  if (record.status === "review") {
    const [pet] = await sql`
      SELECT p.name, app_recipient_locale(${row.ownerUserId}) AS locale
      FROM pets p WHERE p.id = ${row.petId}
    `;
    await safeNotifyIsolated({
      recipient: row.ownerUserId,
      actor: null,
      type: "record_import_ready",
      subjectRef: String(row.petId),
      body: importReadyBody(pet?.locale, { petName: pet?.name, count: record.record_count }),
    });
  }

  return record;
});

async function POST(request) {
  try {
    const body = await request.json().catch(() => null);
    const prepared = await prepare(request, { body });
    if (prepared instanceof Response) return prepared;

    // FAIL SOFT, like /extract: an unreadable or oversized file comes back as an empty proposal rather than an
    // error, because the file itself is already stored and must never be lost over a bad read.
    const proposal = await extractPetRecordsFromDocument(prepared.file);
    const recordCount = countRecords(proposal?.records);

    const record = await store(request, {
      row: {
        ownerUserId: prepared.callerId,
        petId: body.petId,
        filename: String(prepared.file.filename || "").slice(0, 255) || "document",
        documentId: prepared.document?.id ?? (body.documentId ? Number(body.documentId) || null : null),
        proposal: proposal ?? { docType: "other", records: {} },
        docType: proposal?.docType ?? "other",
        recordCount,
        // Nothing structured came out of it: kept, so the owner is told once and it never sits in the inbox.
        status: recordCount > 0 ? "review" : "empty",
      },
    });

    return Response.json({ import: record }, { status: 201 });
  } catch (error) {
    if (error instanceof EnrichmentNotConfiguredError || error?.status === 503) {
      return Response.json({ error: "Automatic reading isn't set up yet" }, { status: 503 });
    }
    console.error("[POST /api/vet-record/imports] Error:", error?.message);
    return Response.json({ error: "Failed to read the document" }, { status: 500 });
  }
}

// Re-exported so the route's own test can check the counting it relies on.
export { countRecords };

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md).
const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET, POST };
