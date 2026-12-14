import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { ALL_PROVIDER_ROLES, requireProviderRole, ProviderAuthError } from "@/app/api/utils/providerAuth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { MAX_SPEAK_LENGTH, synthesize, ttsConfig } from "@/app/api/utils/smartEntry/tts";

// POST /api/providers/[id]/voice/speak { text, locale: "en"|"es" } → audio/mpeg
//
// "Do it by voice" in the business panel answers out loud: someone at the desk (or a vet with a dog on the table) says
// "open Saturdays 9 to 1" and hears "Listo, preparé 2 cosas para que revises" while the cards appear. The same words are
// always on screen, so a refusal here (off, limit, provider down) only means no sound.
//
// The line is PawPi's own, written by the panel from the proposals it already got back — never a client's name, a pet's
// record or anything the business typed. Nothing is stored or logged: the log line carries the outcome, length and
// latency only.
//
// Same voice as the app unless CARTESIA_VOICE_ID_BUSINESS gives the business one of its own (see utils/smartEntry/tts).
// Any active staff may be answered out loud, like .../voice/actions. Dormant (503) while no text-to-speech provider is
// configured. Errors: 400 bad body · 401 · 403 · 404 · 429 · 502 · 503.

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
  const limited =
    (await enforceRateLimit("panel_speak", request, { userId })) ||
    (await enforceRateLimit("panel_speak_daily", request, { userId })) ||
    (await enforceRateLimit("panel_speak_all_daily", request, { subject: "panel-voice:speak" }));
  if (limited) return limited;
  return { userId };
});

async function POST(request, ctx) {
  const started = Date.now();
  const log = (outcome, facts = {}) =>
    console.log(`[panel-voice] speak ${JSON.stringify({ outcome, ...facts, ms: Date.now() - started })}`);
  try {
    const body = await request.json().catch(() => null);
    const text = typeof body?.text === "string" ? body.text.replace(/\s+/g, " ").trim() : "";
    if (!text) return refuse(400, "bad_input", "text is required");
    if (text.length > MAX_SPEAK_LENGTH) return refuse(400, "bad_input", `text is longer than ${MAX_SPEAK_LENGTH} characters`);
    if (body.locale !== "en" && body.locale !== "es") return refuse(400, "bad_input", "locale must be en or es");

    const config = ttsConfig();
    if (!config) return refuse(503, "not_configured", "Spoken answers aren't set up");

    const prepared = await prepare(request, ctx);
    if (prepared instanceof Response) {
      log(`refused_${prepared.status}`);
      return prepared;
    }

    const facts = { provider: config.provider, chars: text.length };
    let audio;
    try {
      audio = await synthesize(config, { text, language: body.locale, business: true });
    } catch (error) {
      log(error?.status ? `provider_${error.status}` : "provider_error", facts);
      return refuse(502, "provider", "The answer could not be read aloud");
    }
    log("ok", { ...facts, bytes: audio.byteLength });
    return new Response(audio, { status: 200, headers: { "content-type": "audio/mpeg", "cache-control": "no-store" } });
  } catch (e) {
    console.error(`[panel-voice] speak failed (${e?.name || "Error"})`);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}

export { POST };
