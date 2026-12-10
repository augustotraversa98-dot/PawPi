import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { ALL_PROVIDER_ROLES, requireProviderRole, ProviderAuthError } from "@/app/api/utils/providerAuth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { anthropicConfig } from "@/app/api/utils/enrichment/config";
import { PANEL_VOICE_LIMITS, proposePanelActions } from "@/app/api/utils/enrichment/panelVoice";

// POST /api/providers/[id]/voice/actions — "Do it by voice" in the business panel.
//   { text, today: "YYYY-MM-DD" (the business's own day), locale?: "es"|"en" }
//   → { actions: [...], degraded: boolean, applied: false }
//
// The text is what someone at the business said (transcribed by .../enrich/transcribe) or typed: "open Saturdays 9 to 1",
// "move Luna's 3 pm to Thursday at 5", "note for Toby: rabies vaccine today, 12 kg". The answer is a list of PROPOSED
// actions; this route WRITES NOTHING. Each one is accepted in the panel through its existing route, which applies its own
// gate: owner|admin for hours, services and products; any staff for the calendar; the owner's care grant for a pet note.
//
// Any active staff can ask (a vet adds notes, the front desk takes appointments). Rate limited per account (20 / 10 min,
// 80 / day) plus one shared daily bucket (1,500), checked BEFORE the model call — a hard cap on what this can spend.
// Neither the text nor the actions are logged or stored. Dormant: no ANTHROPIC_API_KEY → 503.
// Errors: 400 bad body · 401 · 403 · 404 · 429 · 503.

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const refuse = (status, code, error) => Response.json({ error, code }, { status });

const prepare = withRequestContext(async (request, { params }) => {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const userId = await resolveUserId(session.user.id);
  if (userId === null) return Response.json({ error: "User profile not found" }, { status: 404 });
  try {
    await requireProviderRole(params.id, userId, ALL_PROVIDER_ROLES);
  } catch (e) {
    if (e instanceof ProviderAuthError || e?.status === 403 || e?.status === 404) {
      return Response.json({ error: e.message }, { status: e.status ?? 403 });
    }
    throw e;
  }
  if (!anthropicConfig()) return refuse(503, "not_configured", "Voice actions aren't set up yet");
  const limited =
    (await enforceRateLimit("panel_voice", request, { userId })) ||
    (await enforceRateLimit("panel_voice_daily", request, { userId })) ||
    (await enforceRateLimit("panel_voice_all_daily", request, { subject: "panel-voice:all" }));
  if (limited) return limited;
  return { userId };
});

async function POST(request, ctx) {
  const started = Date.now();
  const log = (outcome, facts = {}) =>
    console.log(`[panel-voice] ${JSON.stringify({ outcome, ...facts, ms: Date.now() - started })}`);
  try {
    const body = await request.json().catch(() => null);
    const text = body?.text;
    if (typeof text !== "string" || !text.trim() || text.length > PANEL_VOICE_LIMITS.maxInputChars) {
      return refuse(400, "text_required", "Say or type what you want to do first");
    }
    const today = body?.today;
    if (typeof today !== "string" || !DATE_RE.test(today) || Number.isNaN(Date.parse(`${today}T00:00:00Z`))) {
      return refuse(400, "today_required", "today must be YYYY-MM-DD");
    }
    const locale = body?.locale === "en" ? "en" : "es";

    const prepared = await prepare(request, ctx);
    if (prepared instanceof Response) {
      log(`refused_${prepared.status}`);
      return prepared;
    }

    const { actions, degraded, reason } = await proposePanelActions({ text, today, locale });
    log(degraded ? `degraded_${reason}` : actions.length ? "ok" : "empty", { types: actions.map((a) => a.type) });
    return Response.json({ actions, degraded, applied: false });
  } catch (e) {
    console.error(`[panel-voice] failed (${e?.name || "Error"})`);
    return Response.json({ error: "Failed to read what you asked for" }, { status: 500 });
  }
}

export { POST };
