import { withRequestContext } from "@/app/api/utils/requestContext";
import { extractPetRecordsFromDocument } from "@/app/api/utils/enrichment/petRecords";
import { EnrichmentNotConfiguredError } from "@/app/api/utils/enrichment/config";
import { prepareDocumentRead } from "@/app/api/utils/petDocumentRead";

// AI-1 (night-run 2026-08-18d): POST /api/vet-record/documents/extract — read a STORED pet document
// (photo or PDF) with Claude vision and return a PROPOSED record set. This route WRITES NOTHING —
// it returns { proposal, docType, applied:false } and the owner reviews/confirms in the app, which
// then creates each accepted record through the existing VR-B add routes (0120 attribution applies).
//
// Gated: owner-OR-Editor via resolvePetLogOwner (a Viewer gets 403); dormant (no ANTHROPIC_API_KEY)
// → 503; an unreadable/oversized/garbled file FAILS SOFT to an empty proposal (never a 500) so the
// stored file is never lost. Body: { petId, url, filename, mimeType, aiConsent: true } — or
// { petId, documentId, aiConsent: true } to look the stored file up by id.
//
// CONSENT (Apple 5.1.2(i)): reading sends the file to Anthropic, so the caller must say the person
// allowed it (the app's one-time "Let PawPi read this document?" question). Without `aiConsent: true`
// (the boolean) → 412 consent_required, before the stored file is looked up, fetched or sent anywhere.
// Dormant (no key) keeps answering 503: nothing could be sent.

// Sign-in, the owner-or-Editor gate, the stored-file lookup and the rate limits run in one short request transaction
// that ends BEFORE the file fetch and the vision call. Held across them, the transaction pinned a pooled connection for
// as long as the model took (a PDF read can take tens of seconds), and past the role's 30 s idle-in-transaction timeout
// the session was killed and the owner got a 500 instead of the proposal.
//
// The gate itself lives in utils/petDocumentRead, because vet-record/imports needs exactly the same one.
const prepare = withRequestContext(async (request, { body }) => prepareDocumentRead(request, body));

async function POST(request) {
  try {
    const body = await request.json().catch(() => null);
    const prepared = await prepare(request, { body });
    if (prepared instanceof Response) return prepared;

    const proposal = await extractPetRecordsFromDocument(prepared.file);
    return Response.json({ proposal, docType: proposal.docType, applied: false });
  } catch (error) {
    // Dormant (no key) → clean 503; the extractor is the only thing that throws this.
    if (error instanceof EnrichmentNotConfiguredError || error?.status === 503) {
      return Response.json(
        { error: "Automatic reading isn't set up yet" },
        { status: 503 },
      );
    }
    // Never 500 on a bad file: the extractor already fails soft, but any other unexpected error
    // still degrades to an empty proposal so the stored document is never lost.
    console.error("[Vet Record Extract] Error:", error?.message);
    return Response.json(
      { proposal: { docType: "other", records: {} }, docType: "other", applied: false },
      { status: 200 },
    );
  }
}

export { POST };
