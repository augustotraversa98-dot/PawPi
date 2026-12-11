import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { canUseSmartEntry } from "@/app/api/utils/smartEntry/access";
import { isSmartEntryEnabled, smartEntryDisabledResponse } from "@/app/api/utils/smartEntry/config";
import { recordVoiceUsage } from "@/app/api/utils/smartEntry/usage";
import { MAX_SESSION_SECONDS } from "@/app/api/utils/smartEntry/streaming";
import { emitAiCall } from "@/lib/telemetry/behaviourMetrics";

// POST /api/smart-entry/stream/usage { seconds, ok } → 204
//
// A live take goes from the phone straight to AssemblyAI, so the server cannot see how long it was. The app reports the
// session length AssemblyAI sent back when it closed, and it lands on the same anonymous AssemblyAI meter as recorded takes
// (utils/smartEntry/usage.js: no user id, no audio, no text), so the admin console keeps showing the credit used.
// Best-effort and bounded: seconds are clamped to the token's session cap, with its own small rate limit.

const record = withRequestContext(async (request) => {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const userId = await resolveUserId(session.user.id);
  if (!(await canUseSmartEntry(userId))) return Response.json({ error: "Not available" }, { status: 403 });
  const limited = await enforceRateLimit("smart_entry_stream_usage", request, { userId });
  if (limited) return limited;
  let body = {};
  try {
    body = (await request.json()) || {};
  } catch {
    body = {};
  }
  const raw = Number(body.seconds);
  const seconds = Number.isFinite(raw) && raw > 0 ? Math.min(raw, MAX_SESSION_SECONDS) : 0;
  const ok = body.ok === true;
  await recordVoiceUsage({ provider: "assemblyai", ok, seconds });
  emitAiCall("transcribe", ok ? "ok" : "degraded");
  return new Response(null, { status: 204 });
});

async function POST(request) {
  if (!isSmartEntryEnabled()) return smartEntryDisabledResponse();
  try {
    return await record(request);
  } catch (error) {
    console.error(`[smart-entry] stream usage failed (${error?.name || "Error"})`);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}

export { POST };
