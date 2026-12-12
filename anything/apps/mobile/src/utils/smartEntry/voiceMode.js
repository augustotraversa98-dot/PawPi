// The Voice tab's mode, chosen by the owner and remembered on this phone (per signed-in user, like voiceConsent).
// Three ways in (Tats, 2026-12-12); all three end in the same editable form, to save or keep as a draft:
//   "conversation" (default): PawPi talks back. It asks what to log, listens, asks "¿algo más?", then asks what is missing
//                             one question at a time, out loud, and listens for each answer. Then the form.
//   "note":                   a voice note. Hold the button to talk, let go to think, hold again to go on (or tap to
//                             start / stop). Everything said shows as text; "Enviar" builds the form from all of it.
//   "write":                  just typing, in Quick add's box.
// Older choices are read as their closest new mode: "talk" → conversation, "form" → note.

import AsyncStorage from "@react-native-async-storage/async-storage";

export const VOICE_MODE_PREFIX = "pawpi.voiceMode.";
export const VOICE_MODES = Object.freeze(["conversation", "note", "write"]);
export const DEFAULT_VOICE_MODE = "conversation";
const LEGACY = { talk: "conversation", form: "note" };
const keyFor = (userId) => `${VOICE_MODE_PREFIX}${userId}`;
const hasUser = (userId) => userId !== undefined && userId !== null && userId !== "";

/** A stored value → one of VOICE_MODES. */
export function normalizeVoiceMode(value) {
  if (VOICE_MODES.includes(value)) return value;
  return LEGACY[value] || DEFAULT_VOICE_MODE;
}

/** Never throws. @returns {Promise<"conversation"|"note"|"write">} */
export async function readVoiceMode(userId) {
  if (!hasUser(userId)) return DEFAULT_VOICE_MODE;
  try {
    return normalizeVoiceMode(await AsyncStorage.getItem(keyFor(userId)));
  } catch {
    return DEFAULT_VOICE_MODE;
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
