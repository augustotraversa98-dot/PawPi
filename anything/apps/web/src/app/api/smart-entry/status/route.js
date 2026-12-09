import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { canUseSmartEntry } from "@/app/api/utils/smartEntry/access";
import { isSmartEntryEnabled, smartEntryDisabledResponse } from "@/app/api/utils/smartEntry/config";
import { maxAudioSeconds } from "@/app/api/utils/smartEntry/audio";
import { sttConfig } from "@/app/api/utils/smartEntry/stt";
import { voiceAllowedFor } from "@/app/api/utils/insights";

// GET /api/smart-entry/status → { enabled, voice, voiceProvider, maxSeconds, voiceAllowed } for the signed-in person. The app shows the Quick add entry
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
  // voiceAllowed: false after the owner turned "Help build anonymous pet insights" off (utils/insights.voiceAllowedFor).
  const voiceAllowed = enabled ? await voiceAllowedFor(userId) : true;
  return Response.json({
    enabled,
    voice: stt !== null,
    voiceProvider: stt?.provider ?? null,
    maxSeconds: maxAudioSeconds(),
    voiceAllowed,
  });
});

async function GET(request) {
  if (!isSmartEntryEnabled()) return smartEntryDisabledResponse();
  return signedInStatus(request);
}

export { GET };
