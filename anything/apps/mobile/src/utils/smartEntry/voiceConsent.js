// voiceConsent: the person's permission to use their voice in Quick add, asked once before the microphone is first used and
// saying who processes what (the phone's speech recognizer, PawPi's server and Anthropic for the text; PawPi stores no audio).
//
// Same pattern as utils/aiDocConsent: stored on this device, per signed-in user, in AsyncStorage. It is account data, so
// sign-out and account deletion remove it (utils/accountStorage keeps only device-level keys).

import AsyncStorage from "@react-native-async-storage/async-storage";

export const VOICE_CONSENT_PREFIX = "pawpi.voiceConsent.";
// Phone dictation and recorded voice are asked separately: a recording goes to a speech-to-text provider, which the
// dictation consent never named. "dictation" keeps the original key, so nobody is asked again for what they allowed.
// ".v2" (2026-12-10): the consent now says that in "Solo hablar" the text goes to Claude as soon as the owner stops talking
// (not when they tap Review), and that PawPi's questions can be read aloud. Everyone is asked once more for that.
export const VOICE_CONSENT_VERSION = ".v2";
export const voiceConsentKey = (userId, mode = "dictation") =>
  `${VOICE_CONSENT_PREFIX}${userId}${mode === "recorded" ? ".recorded" : ""}${VOICE_CONSENT_VERSION}`;

const hasUser = (userId) => userId !== undefined && userId !== null && userId !== "";

/** Never throws. @returns {Promise<boolean>} true only after this person allowed it on this phone */
export async function hasVoiceConsent(userId, mode = "dictation") {
  if (!hasUser(userId)) return false;
  try {
    return (await AsyncStorage.getItem(voiceConsentKey(userId, mode))) === "granted";
  } catch {
    return false;
  }
}

/** Never throws. @returns {Promise<boolean>} whether it was saved */
export async function grantVoiceConsent(userId, mode = "dictation") {
  if (!hasUser(userId)) return false;
  try {
    await AsyncStorage.setItem(voiceConsentKey(userId, mode), "granted");
    return true;
  } catch {
    return false;
  }
}
