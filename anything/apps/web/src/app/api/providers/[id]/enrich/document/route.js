import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import {
  requireProviderRole,
  ProviderAuthError,
} from "@/app/api/utils/providerAuth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { EnrichmentNotConfiguredError } from "@/app/api/utils/enrichment/config";
import {
  fetchDocumentCatalog,
  isDocumentEnrichmentConfigured,
} from "@/app/api/utils/enrichment/document";

const MAX_URL_CHARS = 2048;
const MAX_NAME_CHARS = 255;
const MAX_TEXT_CHARS = 200000; // same as DOCUMENT_LIMITS.maxTextChars

function isOptionalString(value, maxChars) {
  return value == null || (typeof value === "string" && value.length <= maxChars);
}

// POST /api/providers/[id]/enrich/document — CONFIRM-FIRST document enrichment (Phase 2 ticket 2.82).
//
// owner|admin uploads a price-list/menu (PDF or Excel/CSV) through the existing provider Storage
// path; the client passes the stored file's { url, filename, mimeType } here. We fetch the file as
// TRANSIENT input, extract + STRUCTURE it into a PROPOSED { services, products } catalog, and return
// it. This route writes NOTHING — the provider reviews the draft in the same confirm-first panel as
// 2.21 and applies each row through the EXISTING owner-identity services/products CRUD routes (RLS +
// validation apply). The file is not attached to the provider unless they choose to elsewhere.
//
// Dormant behind ENRICHMENT_LLM_KEY (the FLAG reuses the existing go-live key): unset → clean 503
// ("not set up yet"). A malformed/unreadable file FAILS SOFT — an empty draft, never a 500.
// A refusal thrown inside the transaction must come back as its own answer: withRequestContext turns anything that
// escapes it into a blanket 500.
function refusal(e) {
  if (e instanceof EnrichmentNotConfiguredError || e?.status === 503) {
    return Response.json({ error: e.message }, { status: 503 });
  }
  if (e instanceof ProviderAuthError || e?.status === 403 || e?.status === 404) {
    return Response.json({ error: e.message }, { status: e.status ?? 403 });
  }
  return null;
}

// Sign-in, role, input and rate limits in one short request transaction that ends BEFORE the file fetch and the model
// call (a transaction held across them pins a pooled connection and can outlive the 30 s idle-in-transaction timeout).
const prepare = withRequestContext(async (request, { params, body }) => {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = await resolveUserId(session.user.id);
    if (userId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }

    // owner|admin only — same gate as the CRUD routes the provider applies the draft through.
    await requireProviderRole(params.id, userId);

    // Dormant: structuring messy documents needs the LLM key. Unset → clean 503 (no crash).
    if (!isDocumentEnrichmentConfigured()) {
      throw new EnrichmentNotConfiguredError();
    }

    const { url, filename, mimeType, text } = body ?? {};
    // Strict shape: every field is an optional, bounded string. Anything else (objects, arrays, a
    // multi-megabyte text blob) is refused before it reaches a parser.
    if (!isOptionalString(url, MAX_URL_CHARS) || !isOptionalString(filename, MAX_NAME_CHARS) ||
      !isOptionalString(mimeType, MAX_NAME_CHARS) || !isOptionalString(text, MAX_TEXT_CHARS)) {
      return Response.json({ error: "Invalid document" }, { status: 400 });
    }
    if (!url && !text) {
      return Response.json(
        { error: "A document url is required" },
        { status: 400 },
      );
    }

    // Each read is a paid model call: capped per account and for everyone, like the other business imports.
    const limited =
      (await enforceRateLimit("business_import", request, { userId })) ||
      (await enforceRateLimit("business_import_daily", request, { userId })) ||
      (await enforceRateLimit("business_import_all_daily", request, { subject: "business-import:all" }));
    if (limited) return limited;

    return { file: { url, filename, mimeType, text } };
  } catch (e) {
    const answer = refusal(e);
    if (answer) return answer;
    throw e;
  }
});

async function POST(request, { params }) {
  try {
    const body = (await request.json().catch(() => ({}))) ?? {};
    const prepared = await prepare(request, { params, body });
    if (prepared instanceof Response) return prepared;
    const { url, filename } = prepared.file;

    // PROPOSAL ONLY — the catalog is returned for review; nothing is written.
    const catalog = await fetchDocumentCatalog(prepared.file);

    return Response.json({
      draft: { services: catalog.services, products: catalog.products },
      sources: { document: filename || url ? "ok" : "none" },
      applied: false,
    });
  } catch (e) {
    const answer = refusal(e);
    if (answer) return answer;
    console.error("[POST /api/providers/[id]/enrich/document] Error:", e?.message);
    return Response.json({ error: "Failed to read document" }, { status: 500 });
  }
}

export { POST };
