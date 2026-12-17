import { auth } from "@/auth";
import sql from "@/app/api/utils/sql";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { enforceAiOwnerLimit } from "@/app/api/utils/aiPayer";
import { canUseSmartEntry } from "@/app/api/utils/smartEntry/access";
import { isSmartEntryEnabled, smartEntryDisabledResponse } from "@/app/api/utils/smartEntry/config";
import { refuseUnverifiedEmail } from "@/app/api/utils/emailVerification";
import { createAgentSession, dynamicVariables, voiceAgentConfig } from "@/app/api/utils/smartEntry/voiceAgent";

// POST /api/smart-entry/voice-agent/session { petId, locale } → { url, token, callId }
//
// The phone cannot hold the Cartesia key, so it asks here for a call-bound session: this route reads just the pet's
// name (never the rest of the record) and the owner's first name, and hands them to Cartesia as dynamic variables
// when it mints the session (POST /v1/agents/websocket/{agent_id}/sessions — Cartesia support, 2026-12-17), so the
// agent has them from the first word with no tool call of its own. `callId` lets the app ask /voice-agent/end to
// purge the call once it hangs up (see that route). Off by default: without SMART_ENTRY_VOICE_AGENT and its settings
// this is a 503 and the app runs the conversation we already have (smart-entry/converse), so the Voice tab never
// breaks.
//
// Order, as the other Quick add routes: the switch (404), sign-in, input, the pet gate (owner or family), the allowlist,
// a verified email, the settings (503), then the limits, then the one-column name read. A provider failure is a 502.
//
// The token is the whole answer and is never logged. The log line carries the outcome and latency only.

const ClientError = (status, error, code) => Response.json({ error, ...(code ? { code } : {}) }, { status });

const prepare = withRequestContext(async (request, { body }) => {
  const session = await auth();
  if (!session?.user?.id) return ClientError(401, "Unauthorized");
  const userId = await resolveUserId(session.user.id);
  // Only to greet the owner by name in the session's dynamic variables; it never reaches a tool call or a log line.
  const owner = session.user.name;
  const petId = Number(body?.petId);
  if (!Number.isInteger(petId) || petId <= 0 || petId > 2147483647) return ClientError(400, "petId is required");
  const locale = String(body?.locale).toLowerCase().startsWith("en") ? "en" : "es";
  const gate = await resolvePetLogOwner(userId, petId);
  if (gate.error) return ClientError(gate.status, gate.error);
  if (!(await canUseSmartEntry(userId))) return ClientError(403, "Quick add isn't available for this account");
  const unverified = await refuseUnverifiedEmail(session.user.id);
  if (unverified) return unverified;
  const config = voiceAgentConfig();
  if (!config) return ClientError(503, "The voice agent isn't set up yet", "not_configured");
  // A call is minutes of a paid agent, so it is limited harder than a single spoken turn.
  const limited =
    (await enforceRateLimit("voice_agent_session", request, { userId })) ||
    (await enforceRateLimit("voice_agent_session_daily", request, { userId })) ||
    (await enforceAiOwnerLimit("voice_agent_session", request, userId, [petId])) ||
    (await enforceRateLimit("voice_agent_session_all_daily", request, { subject: "smart-entry:voice-agent" }));
  if (limited) return limited;
  // The one column this call needs — never the rest of the record (species, breed, history...).
  const [row] = await sql`SELECT name FROM pets WHERE id = ${petId} LIMIT 1`;
  return { config, locale, variables: dynamicVariables({ ownerName: owner, petName: row?.name, locale }) };
});

function logOutcome(started, outcome) {
  console.log(`[smart-entry] voice-agent session ${JSON.stringify({ outcome, ms: Date.now() - started })}`);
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
    const minted = await createAgentSession(prepared.config, prepared.variables);
    if (!minted) {
      logOutcome(started, "degraded");
      return ClientError(502, "The voice agent could not start right now", "provider");
    }
    logOutcome(started, "ok");
    return Response.json({ url: minted.url, token: minted.token, callId: minted.callId });
  } catch (error) {
    console.error(`[smart-entry] voice-agent session failed (${error?.name || "Error"})`);
    return ClientError(500, "Something went wrong");
  }
}

export { POST };
