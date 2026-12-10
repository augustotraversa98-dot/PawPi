import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { requireProviderRole, ProviderAuthError } from "@/app/api/utils/providerAuth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { anthropicConfig } from "@/app/api/utils/enrichment/config";
import { businessImportModel } from "@/app/api/utils/enrichment/businessDraft";
import { loadSiteForProvider } from "@/lib/sites/load";
import { MAX_REQUEST_LENGTH, proposeSiteChanges } from "@/lib/sites/assistant";

// POST /api/providers/[id]/site/assistant — { message, lang: "es"|"en" } → { reply, changes, notes, degraded? }
//
// The PawPi Sites AI editor (Phase 2). The owner says what to change; the answer is a PROPOSAL and this route WRITES
// NOTHING. The panel shows each change (before → after) and applies the accepted ones through PATCH /site and
// PATCH /services/[serviceId], with their own gates.
//
// Order: sign-in, input, owner|admin role, model key (503), rate limit, the site's current data — all in one short
// request transaction that ends BEFORE the model is called. Privacy: the text is never logged; the log line has counts.

const ClientError = (status, error) => Response.json({ error }, { status });

function readInput(body) {
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (!message) return { error: "message is required" };
  if (message.length > MAX_REQUEST_LENGTH) return { error: `message is longer than ${MAX_REQUEST_LENGTH} characters` };
  const lang = body.lang === "en" ? "en" : "es"; // i18n-ok: language code
  return { message, lang };
}

const prepare = withRequestContext(async (request, { params, body }) => {
  try {
    const session = await auth();
    if (!session?.user?.id) return ClientError(401, "Unauthorized");

    const input = readInput(body);
    if (input.error) return ClientError(400, input.error);

    const userId = await resolveUserId(session.user.id);
    if (userId === null) return ClientError(404, "User profile not found");
    await requireProviderRole(params.id, userId, ["owner", "admin"]);

    const cfg = anthropicConfig();
    if (!cfg) return ClientError(503, "The website assistant isn't set up yet");

    const limited =
      (await enforceRateLimit("site_assistant", request, { userId })) ||
      (await enforceRateLimit("site_assistant_daily", request, { userId })) ||
      (await enforceRateLimit("site_assistant_all_daily", request, { subject: "site-assistant:all" }));
    if (limited) return limited;

    const model = await loadSiteForProvider(params.id);
    if (!model) return ClientError(404, "Provider not found");
    if (model.available === false) return ClientError(503, "Websites are not available yet");

    return { input, model, cfg };
  } catch (e) {
    if (e instanceof ProviderAuthError) return ClientError(e.status ?? 403, e.message);
    throw e;
  }
});

function logOutcome(started, outcome, counts = {}) {
  console.log(`[site-assistant] ${JSON.stringify({ outcome, ...counts, ms: Date.now() - started })}`);
}

async function POST(request, { params }) {
  const started = Date.now();
  try {
    // A parse error message quotes the body, so it is swallowed here and never logged.
    const body = await request.json().catch(() => null);
    const prepared = await prepare(request, { params, body });
    if (prepared instanceof Response) {
      logOutcome(started, `refused_${prepared.status}`);
      return prepared;
    }
    const { input, model, cfg } = prepared;
    const result = await proposeSiteChanges(
      { request: input.message, model, lang: input.lang },
      // The cheapest Claude (Haiku 5.5, same as the business import): a website edit needs no bigger model.
      { apiKey: cfg.apiKey, modelId: process.env.SITE_ASSISTANT_MODEL || businessImportModel() },
    );
    logOutcome(started, result.degraded ? result.reason : "ok", {
      changes: result.changes.length,
      notes: result.notes.length,
    });
    return Response.json({
      reply: result.reply,
      changes: result.changes,
      notes: result.notes,
      ...(result.degraded ? { degraded: true } : {}),
    });
  } catch (error) {
    console.error(`[site-assistant] failed (${error?.name || "Error"}${error?.code ? ` ${error.code}` : ""})`);
    return ClientError(500, "Something went wrong");
  }
}

export { POST };
