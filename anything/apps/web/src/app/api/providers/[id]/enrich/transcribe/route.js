import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { ALL_PROVIDER_ROLES, requireProviderRole, ProviderAuthError } from "@/app/api/utils/providerAuth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { DURATION_SLACK_SECONDS, inspectAudio, MAX_AUDIO_BYTES, maxAudioSeconds } from "@/app/api/utils/smartEntry/audio";
import { sttConfig, transcribe } from "@/app/api/utils/smartEntry/stt";
import { recordVoiceUsage } from "@/app/api/utils/smartEntry/usage";
import { readCappedForm } from "@/app/api/utils/smartEntry/form";

// POST /api/providers/[id]/enrich/transcribe (multipart: audio, language?: "es"|"en") → { text } | { text: "", degraded: true }
//
// The business owner talks about their business ("we're open Monday to Friday 9 to 6, a bath is 15,000 and takes an hour")
// and this turns one take into text with the same speech-to-text provider as Quick add (AssemblyAI / Deepgram / ElevenLabs,
// chosen in utils/smartEntry/stt.js). The client appends each take to an editable text box, then sends that text to
// .../enrich/onboarding, which proposes the profile. Several short takes are fine.
//
// Also the voice take for "Do it by voice" (.../voice/actions), where a vet or the front desk talks too, so any active
// staff of THIS business (it only turns audio into text; every write keeps its own gate). Same caps as Quick add (M4A/WAV, ≤ 3 MB, ≤ SMART_ENTRY_MAX_AUDIO_SECONDS), own rate
// limits (per account per 10 min / per day, plus one shared daily bucket) checked BEFORE the upload is read.
// Privacy: the audio is held in memory only, wiped when the request ends, never stored or logged; nor is the transcript.
// Dormant: no speech-to-text key → 503.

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
  const config = sttConfig();
  if (!config) return refuse(503, "not_configured", "Voice transcription isn't set up yet");
  const limited =
    (await enforceRateLimit("business_transcribe", request, { userId })) ||
    (await enforceRateLimit("business_transcribe_daily", request, { userId })) ||
    (await enforceRateLimit("business_transcribe_all_daily", request, { subject: "business-transcribe:all" }));
  if (limited) return limited;
  return { config };
});

function logOutcome(started, outcome, facts = {}) {
  console.log(`[business-import] transcribe ${JSON.stringify({ outcome, ...facts, ms: Date.now() - started })}`);
}

async function POST(request, ctx) {
  const started = Date.now();
  const done = (response, outcome, facts) => {
    logOutcome(started, outcome, facts);
    return response;
  };
  try {
    const prepared = await prepare(request, ctx);
    if (prepared instanceof Response) return done(prepared, `refused_${prepared.status}`);

    const form = await readCappedForm(request, MAX_AUDIO_BYTES);
    if (form === null) return done(refuse(413, "too_large", "That recording is too large"), "too_large");
    const file = form?.get("audio");
    if (!file || typeof file === "string" || file.size === 0) {
      return done(refuse(400, "audio_required", "A recording is required"), "no_audio");
    }
    const language = form.get("language") || null;
    if (language !== null && language !== "es" && language !== "en") {
      return done(refuse(400, "bad_language", "language must be en or es"), "bad_language");
    }
    if (file.size > MAX_AUDIO_BYTES) return done(refuse(413, "too_large", "That recording is too large"), "too_large");

    const audio = Buffer.from(await file.arrayBuffer());
    try {
      const info = inspectAudio(audio);
      if (!info) return done(refuse(415, "audio_type", "Send an M4A or WAV recording"), "bad_type", { bytes: audio.length });
      const facts = { bytes: audio.length, seconds: Math.round(info.seconds), provider: prepared.config.provider };
      const maxSeconds = maxAudioSeconds();
      const limit = maxSeconds + DURATION_SLACK_SECONDS;
      const tooLong = () => refuse(413, "too_long", `Recordings can be up to ${maxSeconds} seconds`);
      if (info.seconds > limit) return done(tooLong(), "too_long", facts);

      let result;
      try {
        result = await transcribe(prepared.config, { audio, mime: info.mime, extension: info.extension, language, keyterms: [] });
      } catch (error) {
        await recordVoiceUsage({ provider: prepared.config.provider, ok: false, seconds: 0 });
        return done(Response.json({ text: "", degraded: true }), error?.status ? `provider_${error.status}` : "provider_error", facts);
      }
      await recordVoiceUsage({ provider: prepared.config.provider, ok: true, seconds: result.seconds ?? info.seconds });
      if (result.seconds !== null && result.seconds > limit) return done(tooLong(), "too_long", facts);
      return done(Response.json({ text: String(result.text ?? "").slice(0, 5000) }), "ok", facts);
    } finally {
      audio.fill(0);
    }
  } catch (error) {
    console.error(`[business-import] transcribe failed (${error?.name || "Error"})`);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}

export { POST };
