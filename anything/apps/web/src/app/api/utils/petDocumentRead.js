import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { enforceAiOwnerLimit } from "@/app/api/utils/aiPayer";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { isPetExtractionConfigured } from "@/app/api/utils/enrichment/config";
import { refuseUnverifiedEmail } from "@/app/api/utils/emailVerification";

// The gate in front of READING a pet document with Claude vision — sign-in, the owner-OR-Editor check, the one-time
// AI permission, the stored-file lookup and the paid-call caps. It was written inside
// vet-record/documents/extract/route.js and lives here now because a second caller needs exactly the same gate:
// vet-record/imports, which reads a file and PARKS the proposal for the owner to review later instead of handing it
// straight back. Same cost, same consent question, same caps — so the same gate, not a second one that could drift.
//
// Everything it does is a short query; the FILE FETCH and the vision call deliberately happen after it returns, in
// the caller, outside the request transaction. Held across them, the transaction pinned a pooled connection for as
// long as the model took and the role's 30 s idle-in-transaction timeout killed the session (that is why /extract
// splits this way — see its own header).
//
// Returns a Response to send back as it is, or { file, callerId, ownerUserId, document }.

/**
 * @param {Request} request
 * @param {{ petId?: any, url?: string, filename?: string, mimeType?: string, documentId?: any, aiConsent?: boolean }} body
 */
export async function prepareDocumentRead(request, body) {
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

  // CONSENT (Apple 5.1.2(i)): reading sends the file to Anthropic, so the caller must say the person allowed it
  // (the app's one-time "Let PawPi read this document?" question). Dormant (no key) keeps answering 503 below:
  // nothing could be sent, so nothing needs permission.
  if (isPetExtractionConfigured() && body?.aiConsent !== true) {
    return Response.json({ error: "consent_required" }, { status: 412 });
  }

  // Optional: resolve the stored file from a documentId (owner-scoped) when no url was passed.
  let document = null;
  if (documentId && !url) {
    const [doc] = await sql`
      SELECT id, file_url, name, document_type
      FROM vet_documents
      WHERE id = ${documentId}
        AND pet_id = ${petId}
        AND owner_user_id = ${gate.ownerUserId}
    `;
    if (!doc) {
      return Response.json({ error: "Document not found" }, { status: 404 });
    }
    document = doc;
    url = doc.file_url;
    filename = filename || doc.name;
  }

  if (!url) {
    return Response.json({ error: "url or documentId is required" }, { status: 400 });
  }

  // Each read is a paid vision call on a file of up to 32 MB: capped per account and for everyone.
  const limited =
    (await enforceRateLimit("document_extract", request, { userId: callerId })) ||
    (await enforceRateLimit("document_extract_daily", request, { userId: callerId })) ||
    (await enforceAiOwnerLimit("document_extract", request, callerId, [petId])) ||
    (await enforceRateLimit("document_extract_all_daily", request, { subject: "document-extract:all" }));
  if (limited) return limited;

  return { file: { url, filename, mimeType }, callerId, ownerUserId: gate.ownerUserId, document };
}
