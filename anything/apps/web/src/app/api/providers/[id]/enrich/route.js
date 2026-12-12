import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { requireProviderRole, ProviderAuthError } from "@/app/api/utils/providerAuth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { buildEnrichmentDraft } from "@/app/api/utils/enrichment";
import {
  EnrichmentNotConfiguredError,
  isEnrichmentConfigured,
} from "@/app/api/utils/enrichment/config";

// POST /api/providers/[id]/enrich — CONFIRM-FIRST enrichment (Phase 2 ticket 2.21).
//
// owner|admin taps "Import from the web"; we read this provider's stored links (2.20) and
// return a PROPOSED draft (description, candidate services, address/phone/hours/photos from
// Google Places). It NEVER writes providers/locations/services — the provider reviews the
// draft and applies it through the EXISTING owner-identity save routes (profile PATCH,
// locations/services CRUD), so RLS + validation always apply. Unverified data never goes live.
//
// Dormant behind keys: no enrichment key configured → clean 503 ("not set up yet"), no crash.
// Best-effort per source: one failing source returns its status, not a 500.
//
// Sign-in, role, links and rate limits run in one short request transaction that ends BEFORE the slow page fetches and
// Places/model calls: a transaction held open across them pins a pooled connection for seconds (the pool is small, so
// a burst of imports would queue every other request) and can outlive the role's 30 s idle-in-transaction timeout.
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

const prepare = withRequestContext(async (request, { params }) => {
  try {
    return await gate(request, params);
  } catch (e) {
    const answer = refusal(e);
    if (answer) return answer;
    throw e;
  }
});

async function gate(request, params) {
  const session = await auth();
  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const userId = await resolveUserId(session.user.id);
  if (userId === null) {
    return Response.json({ error: "User profile not found" }, { status: 404 });
  }

  const providerId = params.id;
  // owner|admin only — same gate as the profile PATCH the provider applies the draft through.
  await requireProviderRole(providerId, userId);

  // Dormant: refuse cleanly when no source is configured (don't server-fetch with nothing).
  if (!isEnrichmentConfigured()) {
    throw new EnrichmentNotConfiguredError();
  }

  // Paid calls (Places, the model) and outbound fetches: capped per account and for everyone, before any of them.
  const limited =
    (await enforceRateLimit("business_import", request, { userId })) ||
    (await enforceRateLimit("business_import_daily", request, { userId })) ||
    (await enforceRateLimit("business_import_all_daily", request, { subject: "business-import:all" }));
  if (limited) return limited;

  // Read the provider's links (the enrichment INPUT). Read-only.
  const rows = await sql`
    SELECT id, name, website_url, instagram_url, facebook_url, google_maps_url
    FROM providers WHERE id = ${providerId} LIMIT 1
  `;
  if (rows.length === 0) {
    return Response.json({ error: "Provider not found" }, { status: 404 });
  }
  return { provider: rows[0] };
}

async function POST(request, ctx) {
  try {
    const prepared = await prepare(request, ctx);
    if (prepared instanceof Response) return prepared;

    const { draft, sources } = await buildEnrichmentDraft(prepared.provider);

    // PROPOSAL ONLY — the caller reviews + applies via the existing save routes.
    return Response.json({ draft, sources, applied: false });
  } catch (e) {
    const answer = refusal(e);
    if (answer) return answer;
    console.error("[POST /api/providers/[id]/enrich] Error:", e?.message);
    return Response.json({ error: "Failed to enrich" }, { status: 500 });
  }
}

export { POST };
