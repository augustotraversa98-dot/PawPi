import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { canUseSmartEntry } from "@/app/api/utils/smartEntry/access";
import { isSmartEntryEnabled, smartEntryDisabledResponse } from "@/app/api/utils/smartEntry/config";
import { purgeAgentCall, voiceAgentConfig } from "@/app/api/utils/smartEntry/voiceAgent";

// POST /api/smart-entry/voice-agent/end { callId } → { purged }
//
// Called once the app hangs up on a call minted by /voice-agent/session, so Cartesia stops holding that one call's
// transcript, recording and dynamic variables (DELETE /agents/calls/{call_id} — the equivalent of zero data
// retention on our plan; see voiceAgent.js). Not tied to a pet: the call is already over, so there is nothing left
// to gate on the pet record, only the same sign-in and allowlist as every other Quick add route, and a sane shape
// for the id Cartesia gave out.
//
// `purged: false` is not an error to the app: the call already happened, and this only means Cartesia keeps that
// one transcript a little longer (it retries once itself before giving up — see purgeAgentCall).

const ClientError = (status, error, code) => Response.json({ error, ...(code ? { code } : {}) }, { status });

const CALL_ID = /^[A-Za-z0-9_-]{8,128}$/;

const prepare = withRequestContext(async (request, { body }) => {
  const session = await auth();
  if (!session?.user?.id) return ClientError(401, "Unauthorized");
  const userId = await resolveUserId(session.user.id);
  const callId = String(body?.callId ?? "").trim();
  if (!CALL_ID.test(callId)) return ClientError(400, "callId is required");
  if (!(await canUseSmartEntry(userId))) return ClientError(403, "Quick add isn't available for this account");
  const config = voiceAgentConfig();
  if (!config) return ClientError(503, "The voice agent isn't set up yet", "not_configured");
  const limited =
    (await enforceRateLimit("voice_agent_end", request, { userId })) ||
    (await enforceRateLimit("voice_agent_end_daily", request, { userId })) ||
    (await enforceRateLimit("voice_agent_end_all_daily", request, { subject: "smart-entry:voice-agent-end" }));
  if (limited) return limited;
  return { config, callId };
});

function logOutcome(started, outcome) {
  console.log(`[smart-entry] voice-agent end ${JSON.stringify({ outcome, ms: Date.now() - started })}`);
}

async function POST(request) {
  if (!isSmartEntryEnabled()) return smartEntryDisabledResponse();
  const started = Date.now();
  try {
    const body = await request.json().catch(() => null);
    const prepared = await prepare(request, { body });
    if (prepared instanceof Response) {
      logOutcome(started, `refused_${prepared.status}`);
      return prepared;
    }
    const purged = await purgeAgentCall(prepared.callId, prepared.config);
    logOutcome(started, purged ? "ok" : "degraded");
    return Response.json({ purged });
  } catch (error) {
    console.error(`[smart-entry] voice-agent end failed (${error?.name || "Error"})`);
    return ClientError(500, "Something went wrong");
  }
}

export { POST };
