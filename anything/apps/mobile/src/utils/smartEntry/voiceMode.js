// The Voice tab's mode, chosen by the owner and remembered on this phone (per signed-in user, like voiceConsent):
//   "talk" (default): just talk. What was said goes straight to Review; PawPi asks what is missing, one question at a time,
//                     and shows a short summary to save.
//   "form":           the words open in Quick add's box first, to check and edit before tapping Review (the full form).

import AsyncStorage from "@react-native-async-storage/async-storage";

export const VOICE_MODE_PREFIX = "pawpi.voiceMode.";
export const VOICE_MODES = Object.freeze(["talk", "form"]);
const keyFor = (userId) => `${VOICE_MODE_PREFIX}${userId}`;
const hasUser = (userId) => userId !== undefined && userId !== null && userId !== "";

/** Never throws. @returns {Promise<"talk"|"form">} */
export async function readVoiceMode(userId) {
  if (!hasUser(userId)) return "talk";
  try {
    return (await AsyncStorage.getItem(keyFor(userId))) === "form" ? "form" : "talk";
  } catch {
    return "talk";
  }
}

/** Never throws. */
export async function saveVoiceMode(userId, mode) {
  if (!hasUser(userId) || !VOICE_MODES.includes(mode)) return;
  try {
    await AsyncStorage.setItem(keyFor(userId), mode);
  } catch {
    // not remembered this time; the choice still applies now
  }
}
