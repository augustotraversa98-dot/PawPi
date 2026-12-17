import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { extractPetRecordsFromDocument } from "@/app/api/utils/enrichment/petRecords";
import { EnrichmentNotConfiguredError } from "@/app/api/utils/enrichment/config";
import { prepareDocumentRead } from "@/app/api/utils/petDocumentRead";
import { countRecords } from "@/app/api/utils/recordImports";
import { createSignedMediaUrl } from "@/app/api/utils/mediaAccess";

// POST /api/vet-record/imports/[importId]/read — read a document that ARRIVED (0221) and is still `pending`.
//
// Why reading is a separate step for mail: it sends the file to Anthropic, and whether that is allowed is a PERSON's
// answer (Apple 5.1.2(i)) that lives in the app. A message that lands while nobody is looking therefore waits, and the
// app asks for it when its owner opens their history — with `aiConsent: true` only if they have allowed it, which the
// shared gate (utils/petDocumentRead) enforces just as it does for an upload. Nothing is read twice: only a row that
// is still `pending` is claimed, and the claim is the UPDATE itself.
//
// Answers { import: { id, status, record_count, doc_type } }. `empty` means it was read and said nothing we could
// use — the file stays in Documents either way.

const prepare = withRequestContext(async (request, { body }) => prepareDocumentRead(request, body));

const claim = withRequestContext(async (_request, { importId, callerId }) => {
  const [row] = await sql`
    SELECT i.id, i.pet_id, i.filename, i.document_id, d.file_url, d.name
    FROM pet_record_imports i
    LEFT JOIN vet_documents d ON d.id = i.document_id
    WHERE i.id = ${importId} AND i.owner_user_id = ${callerId} AND i.status = 'pending'
  `;
  return row ?? null;
});

const finish = withRequestContext(async (_request, { importId, callerId, proposal, recordCount }) => {
  const [row] = await sql`
    UPDATE pet_record_imports
    SET proposal = (${JSON.stringify(proposal)}::text)::jsonb,
        doc_type = ${proposal?.docType ?? "other"},
        record_count = ${recordCount},
        status = ${recordCount > 0 ? "review" : "empty"}
    WHERE id = ${importId} AND owner_user_id = ${callerId} AND status = 'pending'
    RETURNING id, pet_id, status, record_count, doc_type
  `;
  return row ?? null;
});

async function POST(request, { params }) {
  try {
    const body = await request.json().catch(() => ({}));
    // Who is asking, and may they read for this pet at all? The shared gate answers both, and refuses without the
    // person's permission exactly as it does for an upload. It needs the pet, so the row is looked up first.
    const session = await auth();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const callerId = await resolveUserId(session.user.id);
    if (callerId === null) return Response.json({ error: "User profile not found" }, { status: 404 });

    const row = await claim(request, { importId: params.importId, callerId });
    if (!row) return Response.json({ error: "Not found" }, { status: 404 });
    if (!row.file_url) return Response.json({ error: "The file is gone" }, { status: 409 });

    // The reader fetches the file over https, so the stored KEY is exchanged for a short-lived signed URL here
    // rather than by the app (a legacy public URL is already one and passes through).
    let url = row.file_url;
    if (!/^https?:\/\//i.test(url)) {
      url = await createSignedMediaUrl(row.file_url, 60);
      if (!url) return Response.json({ error: "The file is gone" }, { status: 409 });
    }

    const prepared = await prepare(request, {
      body: { ...body, petId: row.pet_id, documentId: row.document_id, url, filename: row.filename },
    });
    if (prepared instanceof Response) return prepared;

    const proposal = await extractPetRecordsFromDocument(prepared.file);
    const recordCount = countRecords(proposal?.records);
    const updated = await finish(request, {
      importId: params.importId,
      callerId,
      proposal: proposal ?? { docType: "other", records: {} },
      recordCount,
    });
    if (!updated) return Response.json({ error: "Not found" }, { status: 404 });
    return Response.json({ import: updated });
  } catch (error) {
    if (error instanceof EnrichmentNotConfiguredError || error?.status === 503) {
      return Response.json({ error: "Automatic reading isn't set up yet" }, { status: 503 });
    }
    console.error("[POST /api/vet-record/imports/[importId]/read] Error:", error?.message);
    return Response.json({ error: "Failed to read the document" }, { status: 500 });
  }
}

export { POST };
