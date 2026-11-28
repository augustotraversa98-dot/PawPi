// voiceConsent: the person's permission to use their voice in Quick add, asked once before the microphone is first used and
// saying who processes what (the phone's speech recognizer, PawPi's server and Anthropic for the text; PawPi stores no audio).
//
// Same pattern as utils/aiDocConsent: stored on this device, per signed-in user, in AsyncStorage. It is account data, so
// sign-out and account deletion remove it (utils/accountStorage keeps only device-level keys).

import AsyncStorage from "@react-native-async-storage/async-storage";

export const VOICE_CONSENT_PREFIX = "pawpi.voiceConsent.";
export const voiceConsentKey = (userId) => `${VOICE_CONSENT_PREFIX}${userId}`;

const hasUser = (userId) => userId !== undefined && userId !== null && userId !== "";

/** Never throws. @returns {Promise<boolean>} true only after this person allowed it on this phone */
export async function hasVoiceConsent(userId) {
  if (!hasUser(userId)) return false;
  try {
    return (await AsyncStorage.getItem(voiceConsentKey(userId))) === "granted";
  } catch {
    return false;
  }
}

/** Never throws. @returns {Promise<boolean>} whether it was saved */
export async function grantVoiceConsent(userId) {
  if (!hasUser(userId)) return false;
  try {
    await AsyncStorage.setItem(voiceConsentKey(userId), "granted");
    return true;
  } catch {
    return false;
  }
}
