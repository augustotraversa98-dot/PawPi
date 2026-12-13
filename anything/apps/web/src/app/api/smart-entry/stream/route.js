import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { enforceAiOwnerLimit, petIdsFromQuery } from "@/app/api/utils/aiPayer";
import { refuseUnverifiedEmail } from "@/app/api/utils/emailVerification";
import { canUseSmartEntry } from "@/app/api/utils/smartEntry/access";
import { isSmartEntryEnabled, smartEntryDisabledResponse } from "@/app/api/utils/smartEntry/config";
import { maxAudioSeconds } from "@/app/api/utils/smartEntry/audio";
import { readKeyterms } from "@/app/api/utils/smartEntry/keyterms";
import {
  CONVERSATION_MAX_SESSION_SECONDS,
  mintStreamingToken,
  STREAM_SAMPLE_RATE,
  streamingConfig,
  streamingUrl,
} from "@/app/api/utils/smartEntry/streaming";
import { emitAiCall, refusalOutcome } from "@/lib/telemetry/behaviourMetrics";

// POST /api/smart-entry/stream { language?: "es"|"en", keyterms?: "Mango,Luna" }
//   → { url, sampleRate, maxSeconds } | 503 { code: "not_configured" } | 429 | 404 { disabled: true }
//
// Live voice: the app opens `url` (AssemblyAI Realtime, Veterinary Mode, EU) and streams 16 kHz mono PCM; the words come
// back while the person talks. The url carries a token that expires in 30 s and caps the session at 90 s, and every
// setting (model, Vet Mode, region) is chosen here, so the app cannot pick another. See utils/smartEntry/streaming.js.
//
// A live take IS a take: it draws on the SAME per-person and shared buckets as a recorded take (/transcribe), so going
// live never raises what one person or everyone can spend. Any refusal → the app records and uses /transcribe instead.
//
// Privacy: the audio never reaches PawPi's server on this path. The token is never logged; the log line carries the outcome
// and latency only.

const refuse = (status, code, error) => Response.json({ error, code }, { status });

const prepare = withRequestContext(async (request, { conversation = false } = {}) => {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const userId = await resolveUserId(session.user.id);
  if (!(await canUseSmartEntry(userId))) return refuse(403, "not_available", "Quick add isn't available for this account");
  const unverified = await refuseUnverifiedEmail(session.user.id);
  if (unverified) return unverified;
  const config = streamingConfig();
  if (!config) return refuse(503, "not_configured", "Live voice isn't set up");
  // PERF (the mic took ~2 s to start, Dec 2026): the five limit checks below are ~1.5 s of round trips to the database, and
  // asking AssemblyAI for the token used to wait for all of them. The person is signed in, allowed and verified by now, so
  // the token is asked for while the limits are checked. If a limit refuses, the token is dropped unseen (it expires in 30 s
  // and costs nothing; AssemblyAI bills session time, and only a returned token can open a session).
  // A conversation keeps one line open for all its turns (CONVERSATION_MAX_SESSION_SECONDS); one take, one short line.
  const token = mintStreamingToken(config, conversation ? { maxSessionSeconds: CONVERSATION_MAX_SESSION_SECONDS } : undefined).then(
    (value) => ({ value }),
    (error) => ({ error }),
  );
  const limited =
    (await enforceRateLimit("smart_entry_transcribe", request, { userId })) ||
    (await enforceRateLimit("smart_entry_transcribe_daily", request, { userId })) ||
    (await enforceRateLimit("smart_entry_transcribe_monthly", request, { userId })) ||
    (await enforceAiOwnerLimit("smart_entry_transcribe", request, userId, petIdsFromQuery(request))) ||
    (await enforceRateLimit("smart_entry_transcribe_all_daily", request, { subject: "smart-entry:all" }));
  if (limited) return limited;
  return { config, token };
});

function logOutcome(started, outcome) {
  console.log(`[smart-entry] stream ${JSON.stringify({ outcome, ms: Date.now() - started })}`);
}

async function readBody(request) {
  try {
    const body = await request.json();
    return body && typeof body === "object" ? body : {};
  } catch {
    return {};
  }
}

async function handle(request, started) {
  // The body is read first so a bad language is refused before any token is asked for.
  const body = await readBody(request);
  const language = body.language ?? null;
  const badLanguage = language !== null && language !== "es" && language !== "en";
  const keyterms = readKeyterms(body.keyterms);
  const conversation = body.conversation === true;
  if (badLanguage) {
    logOutcome(started, "bad_language");
    return refuse(400, "bad_language", "language must be en or es");
  }

  const prepared = await prepare(request, { conversation });
  if (prepared instanceof Response) {
    if (prepared.status === 429 || prepared.status === 403) emitAiCall("transcribe", refusalOutcome(prepared.status));
    logOutcome(started, `refused_${prepared.status}`);
    return prepared;
  }

  const { value: token, error } = await prepared.token;
  if (error || !token) {
    logOutcome(started, error?.status ? `provider_${error.status}` : "provider_error");
    return refuse(503, "unavailable", "Live voice isn't available right now");
  }
  logOutcome(started, "ok");
  return Response.json({
    url: streamingUrl(prepared.config, { token, language, keyterms, conversation }),
    sampleRate: STREAM_SAMPLE_RATE,
    maxSeconds: maxAudioSeconds(),
  });
}

async function POST(request) {
  if (!isSmartEntryEnabled()) return smartEntryDisabledResponse();
  const started = Date.now();
  try {
    return await handle(request, started);
  } catch (error) {
    console.error(`[smart-entry] stream failed (${error?.name || "Error"})`);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}

export { POST };
