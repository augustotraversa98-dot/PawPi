import { withRequestContext } from "@/app/api/utils/requestContext";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { readKeyterms } from "@/app/api/utils/smartEntry/keyterms";
import {
  mintStreamingToken,
  STREAM_SAMPLE_RATE,
  streamingConfig,
  streamingUrl,
  VISIT_MAX_SESSION_SECONDS,
} from "@/app/api/utils/smartEntry/streaming";
import { visitStaffGate } from "@/app/api/utils/visitAccess";

// POST /api/providers/[id]/visit-summaries/stream { language?: "es"|"en", keyterms?: "Luna,Toby" }
//   → { url, sampleRate, maxSeconds } | 503 { code: "not_configured" | "unavailable" } | 429 | 403
//
// Recording a vet visit: the phone streams the consultation straight to AssemblyAI Realtime (Veterinary Mode, EU) and
// the words come back while the vet talks. One session lasts up to an hour (VISIT_MAX_SESSION_SECONDS); if the line
// drops the app asks for another and carries on, so each call here is one session and is rate limited (visit_record_*).
// The token in `url` expires in 30 s and every setting (model, Vet Mode, region) is chosen here.
//
// Privacy: the audio never reaches PawPi's server. Nothing here logs the token or a word.

const refuse = (status, code, error) => Response.json({ error, code }, { status });

const prepare = withRequestContext(async (request, ctx) => {
  const gate = await visitStaffGate(ctx.params);
  if (gate instanceof Response) return gate;
  const config = streamingConfig();
  if (!config) return refuse(503, "not_configured", "Recording visits isn't set up yet");
  const limited =
    (await enforceRateLimit("visit_record", request, { userId: gate.userId })) ||
    (await enforceRateLimit("visit_record_daily", request, { userId: gate.userId })) ||
    (await enforceRateLimit("visit_record_all_daily", request, { subject: "visit-record:all" }));
  if (limited) return limited;
  return { config };
});

async function POST(request, ctx) {
  const started = Date.now();
  const log = (outcome) => console.log(`[visit-summaries] stream ${JSON.stringify({ outcome, ms: Date.now() - started })}`);
  try {
    const body = await request
      .clone()
      .json()
      .catch(() => ({}));
    const prepared = await prepare(request, ctx);
    if (prepared instanceof Response) {
      log(`refused_${prepared.status}`);
      return prepared;
    }
    const language = body?.language ?? "es";
    if (language !== null && language !== "es" && language !== "en") return refuse(400, "bad_language", "language must be en or es");
    const keyterms = readKeyterms(body?.keyterms);
    let token;
    try {
      token = await mintStreamingToken(prepared.config, { maxSessionSeconds: VISIT_MAX_SESSION_SECONDS });
    } catch (error) {
      log(error?.status ? `provider_${error.status}` : "provider_error");
      return refuse(503, "unavailable", "Recording isn't available right now");
    }
    log("ok");
    return Response.json({
      url: streamingUrl(prepared.config, { token, language, keyterms }),
      sampleRate: STREAM_SAMPLE_RATE,
      maxSeconds: VISIT_MAX_SESSION_SECONDS,
    });
  } catch (error) {
    console.error(`[visit-summaries] stream failed (${error?.name || "Error"})`);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}

export { POST };
