import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { enforceRateLimit } from "@/app/api/utils/rateLimit";
import { enforceAiOwnerLimit, petIdsFrom } from "@/app/api/utils/aiPayer";
import { canUseSmartEntry } from "@/app/api/utils/smartEntry/access";
import { isSmartEntryEnabled, smartEntryDisabledResponse } from "@/app/api/utils/smartEntry/config";
import { MAX_SPEAK_LENGTH, synthesize, ttsConfig } from "@/app/api/utils/smartEntry/tts";
import { refuseUnverifiedEmail } from "@/app/api/utils/emailVerification";

// POST /api/smart-entry/speak { text, locale: "en"|"es" } → audio/mpeg
//
// Quick add reads its follow-up question aloud ("¿Qué días corrió Mango?") after a take that came by voice, so the owner can
// answer by talking again. The app shows the same question as text, so a refusal here (off, limit, provider down) only
// means no sound.
//
// Order: the switch (404) first, then sign-in, the Quick add allowlist, the provider (503 while SMART_ENTRY_TTS_PROVIDER is
// unset), the text, and the per-person and shared limits. Only then the provider. Cost cap: a question is short (about 60
// characters) and at most MAX_SPEAK_LENGTH; with the monthly bucket one account is at most ~240K characters a month
// (about $3.60 with AssemblyAI, $9.60 with ElevenLabs Flash), and the shared daily bucket bounds everyone together.
//
// Privacy: the text is never logged or stored. The log line carries the outcome, length and latency only.

const refuse = (status, code, error) => Response.json({ error, code }, { status });

function readText(body) {
  const text = typeof body?.text === "string" ? body.text.replace(/\s+/g, " ").trim() : "";
  if (!text) return { error: "text is required" };
  if (text.length > MAX_SPEAK_LENGTH) return { error: `text is longer than ${MAX_SPEAK_LENGTH} characters` };
  if (body.locale !== "en" && body.locale !== "es") return { error: "locale must be en or es" };
  return { text, language: body.locale };
}

const prepare = withRequestContext(async (request, { body }) => {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const userId = await resolveUserId(session.user.id);
  if (!(await canUseSmartEntry(userId))) return refuse(403, "not_available", "Quick add isn't available for this account");
  const unverified = await refuseUnverifiedEmail(session.user.id);
  if (unverified) return unverified;
  const config = ttsConfig();
  if (!config) return refuse(503, "not_configured", "Spoken questions aren't set up");
  const input = readText(body);
  if (input.error) return refuse(400, "bad_input", input.error);
  const limited =
    (await enforceRateLimit("smart_entry_speak", request, { userId })) ||
    (await enforceRateLimit("smart_entry_speak_daily", request, { userId })) ||
    (await enforceRateLimit("smart_entry_speak_monthly", request, { userId })) ||
    (await enforceAiOwnerLimit("smart_entry_speak", request, userId, petIdsFrom(body))) ||
    (await enforceRateLimit("smart_entry_speak_all_daily", request, { subject: "smart-entry:speak" }));
  if (limited) return limited;
  return { config, ...input };
});

function logOutcome(started, outcome, facts = {}) {
  console.log(`[smart-entry] speak ${JSON.stringify({ outcome, ...facts, ms: Date.now() - started })}`);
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
    const facts = { provider: prepared.config.provider, chars: prepared.text.length };
    let audio;
    try {
      audio = await synthesize(prepared.config, { text: prepared.text, language: prepared.language });
    } catch (error) {
      logOutcome(started, error?.status ? `provider_${error.status}` : "provider_error", facts);
      return refuse(502, "provider", "The question could not be read aloud");
    }
    logOutcome(started, "ok", { ...facts, bytes: audio.byteLength });
    return new Response(audio, { status: 200, headers: { "content-type": "audio/mpeg", "cache-control": "no-store" } });
  } catch (error) {
    console.error(`[smart-entry] speak failed (${error?.name || "Error"})`);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}

export { POST };
