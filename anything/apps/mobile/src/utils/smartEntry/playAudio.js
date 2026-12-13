// A question read aloud (MP3 bytes from /api/smart-entry/speak): written to the cache, played, then deleted. Shared by
// Quick add's follow-up card, onboarding by voice and the Voice tab's conversation. Any failure is silent: the words are
// always on screen too.
//   current: a ref that holds what is playing, so the caller can stop it.
//
// playQuestion resolves when the sound has FINISHED (or was stopped, or could not play), so a conversation can listen
// right after PawPi stops talking and never records its own voice.

import { fetchQuestionAudio } from "@/utils/smartEntry/api";

// A sound that never reports its end (a stuck player) still lets the conversation go on.
const MAX_PLAY_MS = 30000;

// keepMic: a live conversation plays PawPi's line between two listening turns. Playing with allowsRecordingIOS:false
// switches the iOS audio session to Playback, and the live microphone (react-native-audio-api) did not switch it back on
// the next turn: Tats, build 50, the 2nd answer was never heard. With keepMic the session stays PlayAndRecord.
export function playQuestion(bytes, current, { keepMic = false } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(guard);
      resolve();
    };
    const guard = setTimeout(() => {
      stopQuestion(current);
      done();
    }, MAX_PLAY_MS);
    (async () => {
      try {
        const { File, Paths } = require("expo-file-system");
        const { Audio } = require("expo-av");
        const file = new File(Paths.cache, `pawpi-question-${Date.now()}.mp3`);
        file.write(bytes);
        await Audio.setAudioModeAsync({ allowsRecordingIOS: !!keepMic, playsInSilentModeIOS: true });
        const { sound } = await Audio.Sound.createAsync({ uri: file.uri }, { shouldPlay: true });
        current.current = { sound, file, done };
        sound.setOnPlaybackStatusUpdate((status) => {
          if (status?.didJustFinish) stopQuestion(current);
        });
      } catch {
        done(); // no sound: the words are on screen
      }
    })();
  });
}

export function stopQuestion(current) {
  const playing = current?.current;
  if (!current || !playing) return;
  current.current = null;
  try {
    playing.sound.stopAsync?.().catch(() => {});
    playing.sound.unloadAsync?.().catch(() => {});
  } catch {
    // already unloaded
  }
  try {
    playing.file.delete();
  } catch {
    // already gone
  }
  playing.done?.();
}

/**
 * Say one line out loud when the server can (info.speak), and resolve once it has been said (or at once when it cannot).
 * The caller shows the same words on screen. `cancelled()` lets a screen that closed meanwhile skip the sound.
 */
export async function sayLine({ text, locale, petId, speak, current, cancelled = () => false, keepMic = false }) {
  if (!speak || !text) return;
  // Tats: "takes too long to answer". The first sentence is made on its own (short, so it comes back first) and starts
  // playing while the rest is still being made: "Dale, anotamos eso." plays while "¿Qué día…?" is on its way.
  const [first, rest] = splitFirstSentence(text);
  const firstAudio = fetchQuestionAudio({ text: first, locale, petId });
  const restAudio = rest ? fetchQuestionAudio({ text: rest, locale, petId }) : null;
  const bytes = await firstAudio;
  if (cancelled()) return;
  if (bytes) await playQuestion(bytes, current, { keepMic });
  if (!restAudio || cancelled()) return;
  const more = await restAudio;
  if (!more || cancelled()) return;
  await playQuestion(more, current, { keepMic });
}

/** [first sentence, the rest] when the line has a short opening sentence worth saying first; else [text, ""]. */
export function splitFirstSentence(text) {
  const line = String(text || "").trim();
  const match = line.match(/^(.{6,120}?[.!?…])\s+(\S[\s\S]*)$/);
  if (!match) return [line, ""];
  return [match[1].trim(), match[2].trim()];
}
