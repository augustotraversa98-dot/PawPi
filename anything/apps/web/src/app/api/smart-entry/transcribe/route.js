import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { canUseSmartEntry } from "@/app/api/utils/smartEntry/access";
import { isSmartEntryEnabled, MAX_TEXT_LENGTH, smartEntryDisabledResponse } from "@/app/api/utils/smartEntry/config";
import { DURATION_SLACK_SECONDS, inspectAudio, MAX_AUDIO_BYTES, maxAudioSeconds } from "@/app/api/utils/smartEntry/audio";
import { readKeyterms } from "@/app/api/utils/smartEntry/keyterms";
import { sttConfig, transcribe } from "@/app/api/utils/smartEntry/stt";
import { recordVoiceUsage } from "@/app/api/utils/smartEntry/usage";

// POST /api/smart-entry/transcribe (multipart: audio, language?: "es"|"en", keyterms?: "Mango,Luna")
//   → { text } | { text: "", degraded: true }
//
// A server proxy to the speech-to-text provider (AssemblyAI, Deepgram or ElevenLabs, chosen in stt.js), so the key stays
// on the server.
//
// Voice is for everyone, whatever their "Help build anonymous pet insights" choice (owner decision 2026-12-10, which
// reverses the 2026-12-09 link). Nothing about a take is kept for anyone, so there is nothing to leave out for an opt-out.
// DORMANT: off unless SMART_ENTRY_ENABLED, 503 unless a provider key is set. keyterms are the pets' names, a hint only.
//
// Cost guard, so the credits cannot run out: every take is capped (SMART_ENTRY_MAX_AUDIO_SECONDS, at most 60), and the
// rate limiter counts takes per person per 10 minutes, per day and per month, plus one shared daily bucket for everyone.
//
// Order: the switch (404 { disabled: true } before any other work), sign-in, Pro seam, key, rate limit — all BEFORE the
// upload is read — then the size cap, the format and length caps, and only then the provider.
//
// Privacy: the audio is held in memory only, wiped when the request ends, never stored and never logged; neither is the
// transcript. The one log line carries outcome, size, length and latency. Each provider call adds one to an anonymous daily
// counter per provider (utils/smartEntry/usage.js, no user id) so the admin console can track the provider credit.
//   400 'audio_required' | 'bad_language' · 413 'too_large' | 'too_long' · 415 'audio_type' · 429 · 503

// The file plus the language field and the multipart wrapping.
const BODY_BYTES = MAX_AUDIO_BYTES + 64 * 1024;

const refuse = (status, code, error) => Response.json({ error, code }, { status });

// The database work, in one short transaction that ends before anything is uploaded or sent on.
const prepare = withRequestContext(async (request) => {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const userId = await resolveUserId(session.user.id);
  if (!(await canUseSmartEntry(userId))) return refuse(403, "not_available", "Quick add isn't available for this account");
  const config = sttConfig();
  if (!config) return refuse(503, "not_configured", "Voice transcription isn't set up yet");
  const limited =
    (await enforceRateLimit("smart_entry_transcribe", request, { userId })) ||
    (await enforceRateLimit("smart_entry_transcribe_daily", request, { userId })) ||
    (await enforceRateLimit("smart_entry_transcribe_monthly", request, { userId })) ||
    (await enforceRateLimit("smart_entry_transcribe_all_daily", request, { subject: "smart-entry:all" }));
  if (limited) return limited;
  return { config };
});

// The multipart form, read up to the cap: null when it is longer (the rest is never read), undefined when unreadable.
async function readCappedForm(request) {
  if (Number(request.headers.get("content-length")) > BODY_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return undefined;
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > BODY_BYTES) {
        reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
    const headers = { "content-type": request.headers.get("content-type") ?? "" };
    return await new Response(Buffer.concat(chunks), { headers }).formData();
  } catch {
    return undefined;
  } finally {
    chunks.forEach((chunk) => chunk.fill(0));
  }
}

function logOutcome(started, outcome, facts = {}) {
  console.log(`[smart-entry] transcribe ${JSON.stringify({ outcome, ...facts, ms: Date.now() - started })}`);
}

async function handle(request, started) {
  const prepared = await prepare(request);
  if (prepared instanceof Response) {
    logOutcome(started, `refused_${prepared.status}`);
    return prepared;
  }

  const done = (response, outcome, facts) => {
    logOutcome(started, outcome, facts);
    return response;
  };
  const form = await readCappedForm(request);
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
  const keyterms = readKeyterms(form.get("keyterms"));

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
      result = await transcribe(prepared.config, { audio, mime: info.mime, extension: info.extension, language, keyterms });
    } catch (error) {
      await recordVoiceUsage({ provider: prepared.config.provider, ok: false, seconds: 0 });
      return done(Response.json({ text: "", degraded: true }), error?.status ? `provider_${error.status}` : "provider_error", facts);
    }
    await recordVoiceUsage({ provider: prepared.config.provider, ok: true, seconds: result.seconds ?? info.seconds });
    // The header said it was short; the provider measured otherwise.
    if (result.seconds !== null && result.seconds > limit) return done(tooLong(), "too_long", facts);
    return done(Response.json({ text: result.text.slice(0, MAX_TEXT_LENGTH) }), "ok", facts);
  } finally {
    audio.fill(0);
  }
}

async function POST(request) {
  if (!isSmartEntryEnabled()) return smartEntryDisabledResponse();
  const started = Date.now();
  try {
    return await handle(request, started);
  } catch (error) {
    console.error(`[smart-entry] transcribe failed (${error?.name || "Error"}${error?.code ? ` ${error.code}` : ""})`);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}

export { POST };
