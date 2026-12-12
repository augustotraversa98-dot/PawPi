import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { enforceAiOwnerLimit } from "@/app/api/utils/aiPayer";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { extractPetRecordsFromDocument } from "@/app/api/utils/enrichment/petRecords";
import { EnrichmentNotConfiguredError, isPetExtractionConfigured } from "@/app/api/utils/enrichment/config";
import { refuseUnverifiedEmail } from "@/app/api/utils/emailVerification";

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
const prepare = withRequestContext(async (request, { body }) => {
  const session = await auth();
  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let { petId, url, filename, mimeType, documentId } = body || {};
  if (!petId) {
    return Response.json({ error: "petId is required" }, { status: 400 });
  }

  const callerId = await resolveUserId(session.user.id);
  const gate = await resolvePetLogOwner(callerId, petId);
  if (gate.error) {
    return Response.json({ error: gate.error }, { status: gate.status });
  }
  const unverified = await refuseUnverifiedEmail(session.user.id);
  if (unverified) return unverified;

  if (isPetExtractionConfigured() && body?.aiConsent !== true) {
    return Response.json({ error: "consent_required" }, { status: 412 });
  }

  // Optional: resolve the stored file from a documentId (owner-scoped) when no url was passed.
  if (documentId && !url) {
    const [doc] = await sql`
      SELECT file_url, name, document_type
      FROM vet_documents
      WHERE id = ${documentId}
        AND pet_id = ${petId}
        AND owner_user_id = ${gate.ownerUserId}
    `;
    if (!doc) {
      return Response.json({ error: "Document not found" }, { status: 404 });
    }
    url = doc.file_url;
    filename = filename || doc.name;
  }

  if (!url) {
    return Response.json(
      { error: "url or documentId is required" },
      { status: 400 },
    );
  }

  // Each read is a paid vision call on a file of up to 32 MB: capped per account and for everyone.
  const limited =
    (await enforceRateLimit("document_extract", request, { userId: callerId })) ||
    (await enforceRateLimit("document_extract_daily", request, { userId: callerId })) ||
    (await enforceAiOwnerLimit("document_extract", request, callerId, [petId])) ||
    (await enforceRateLimit("document_extract_all_daily", request, { subject: "document-extract:all" }));
  if (limited) return limited;

  return { file: { url, filename, mimeType } };
});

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
