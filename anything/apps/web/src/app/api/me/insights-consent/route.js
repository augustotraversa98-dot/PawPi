import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import {
  INSIGHTS_CONSENT_SOURCES,
  INSIGHTS_CONSENT_VERSION,
  isMissingInsightsSchema,
  readInsightsContribution,
  recordInsightsContribution,
} from "@/app/api/utils/insights";

// /api/me/insights-consent — the owner's "Help build anonymous pet insights" choice (migration 0182).
//   GET → { contributing, version }   contributing defaults to true (on by default, opt-out).
//   PUT { contributing: boolean, source?: "settings" | "prompt" | "smart_entry" | "onboarding" } → { contributing, version }
// Each PUT appends a row to the insights_consents ledger (owner-scoped RLS, append-only), so the history of the choice is provable.

async function GET() {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const ownerUserId = await resolveUserId(session.user.id);
  if (ownerUserId === null || ownerUserId === undefined) {
    return Response.json({ contributing: true, version: INSIGHTS_CONSENT_VERSION });
  }
  try {
    const contributing = await readInsightsContribution(ownerUserId);
    return Response.json({ contributing, version: INSIGHTS_CONSENT_VERSION });
  } catch (e) {
    console.error("[GET /api/me/insights-consent] Error:", e?.code ?? e?.message);
    return Response.json({ error: "Failed to load the setting" }, { status: 500 });
  }
}

async function PUT(request) {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (typeof body?.contributing !== "boolean") {
    return Response.json({ error: "contributing must be true or false" }, { status: 400 });
  }
  const source = body.source === undefined ? "settings" : body.source;
  if (!INSIGHTS_CONSENT_SOURCES.includes(source)) {
    return Response.json({ error: "unknown source" }, { status: 400 });
  }
  const ownerUserId = await resolveUserId(session.user.id);
  if (ownerUserId === null || ownerUserId === undefined) {
    return Response.json({ error: "Profile not found" }, { status: 404 });
  }
  try {
    await recordInsightsContribution(ownerUserId, body.contributing, source);
    return Response.json({ contributing: body.contributing, version: INSIGHTS_CONSENT_VERSION });
  } catch (e) {
    if (isMissingInsightsSchema(e)) return Response.json({ error: "Not available yet" }, { status: 503 });
    console.error("[PUT /api/me/insights-consent] Error:", e?.code ?? e?.message);
    return Response.json({ error: "Failed to save the setting" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
const wrappedPUT = withRequestContext(PUT);
export { wrappedGET as GET, wrappedPUT as PUT };
