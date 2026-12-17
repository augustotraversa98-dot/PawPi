import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { canUseSmartEntry } from "@/app/api/utils/smartEntry/access";
import { isSmartEntryEnabled, smartEntryDisabledResponse } from "@/app/api/utils/smartEntry/config";
import { maxAudioSeconds } from "@/app/api/utils/smartEntry/audio";
import { sttConfig } from "@/app/api/utils/smartEntry/stt";
import { RATE_LIMITS } from "@/app/api/utils/rateLimit";
import { ttsConfig } from "@/app/api/utils/smartEntry/tts";
import { streamingConfig } from "@/app/api/utils/smartEntry/streaming";
import { voiceAgentConfig } from "@/app/api/utils/smartEntry/voiceAgent";

// GET /api/smart-entry/status → { enabled, voice, voiceProvider, maxSeconds, voiceAllowed, dailyTakes } for the signed-in person. The app shows the Quick add entry
// points only when `enabled` is true. `voice` says a speech-to-text provider is set up: the app then records and sends the
// audio to /transcribe; otherwise it falls back to the phone's own dictation. `maxSeconds` is the cap on one take. With SMART_ENTRY_ENABLED unset it answers 404 { disabled: true } before any other work.

const signedInStatus = withRequestContext(async () => {
  const session = await auth();
  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const userId = await resolveUserId(session.user.id);
  const enabled = await canUseSmartEntry(userId);
  const stt = enabled ? sttConfig() : null;
  // The provider's NAME only (the consent screen says who hears the recording), never its key or model.
  // voiceAllowed is always true: voice is for everyone, whatever their insights choice (owner decision 2026-12-10). It stays
  // in the answer because app builds from 2026-12-09 hide the mic when it is false.
  return Response.json({
    enabled,
    voice: stt !== null,
    voiceProvider: stt?.provider ?? null,
    maxSeconds: maxAudioSeconds(),
    voiceAllowed: true,
    // How many recorded takes one person gets a day (the transcribe route's daily bucket), so the Voice tab can say it.
    // Read from the limiter itself, so the sentence never drifts from the limit. A future paid plan raises it here.
    dailyTakes: RATE_LIMITS.smart_entry_transcribe_daily.limit,
    // Follow-up questions can be read aloud (/speak): only when SMART_ENTRY_TTS_PROVIDER is set. Otherwise text only.
    speak: enabled && ttsConfig() !== null,
    // Live voice (/stream): words while the person talks, AssemblyAI Realtime with Veterinary Mode. App builds with the live
    // audio module try it first and fall back to a recorded take; older builds ignore it.
    live: enabled && stt !== null && streamingConfig() !== null,
    // Cartesia's managed voice agent (the Voice tab's live call): off by default (SMART_ENTRY_VOICE_AGENT). An app build
    // without the live audio module ignores this and keeps the per-turn conversation (smart-entry/converse) it already has.
    voiceAgent: enabled && voiceAgentConfig() !== null,
  });
});

async function GET(request) {
  if (!isSmartEntryEnabled()) return smartEntryDisabledResponse();
  return signedInStatus(request);
}

export { GET };
