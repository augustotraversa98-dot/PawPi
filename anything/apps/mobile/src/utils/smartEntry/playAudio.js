// A question read aloud (MP3 bytes from /api/smart-entry/speak): written to the cache, played, then deleted. Shared by
// Quick add's follow-up card, onboarding by voice and the Voice tab's conversation. Any failure is silent: the words are
// always on screen too.
//   current: a ref that holds what is playing, so the caller can stop it.
//
// playQuestion resolves when the sound has FINISHED (or was stopped, or could not play), so a conversation can listen
// right after PawPi stops talking and never records its own voice.

import { fetchQuestionAudio } from "@/utils/smartEntry/api";

// What /api/smart-entry/speak reads aloud in one request (MAX_SPEAK_LENGTH, server side).
const MAX_SPEAK_CHARS = 240;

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
  // The conversation's opening line is longer than one request may carry, so it goes in sentence-sized pieces, each
  // already being made while the one before it plays.
  const pieces = splitForSpeech(text);
  const pending = pieces.map((piece) => fetchQuestionAudio({ text: piece, locale, petId }));
  for (const audio of pending) {
    const bytes = await audio;
    if (cancelled()) return;
    if (bytes) await playQuestion(bytes, current, { keepMic });
  }
}

/**
 * One spoken line → the pieces to make and play in order: a short first sentence so the sound starts early, then
 * whole sentences packed up to MAX_SPEAK_CHARS (what /api/smart-entry/speak accepts in one request). A line that fits
 * in one piece and has no short opener stays whole.
 */
export function splitForSpeech(text, max = MAX_SPEAK_CHARS) {
  const line = String(text || "").trim();
  if (!line) return [];
  const sentences = line.match(/[^.!?…]+[.!?…]*\s*/g)?.map((s) => s.trim()).filter(Boolean) ?? [line];
  const pieces = [];
  for (const sentence of sentences) {
    const last = pieces[pieces.length - 1];
    // The first sentence is said on its own when it is short enough to come back fast.
    const openerAlone = pieces.length === 1 && sentences.length > 1 && last.length <= 120;
    if (!last || openerAlone || `${last} ${sentence}`.length > max) pieces.push(sentence);
    else pieces[pieces.length - 1] = `${last} ${sentence}`;
  }
  // A sentence longer than one request on its own: cut it where it still fits.
  return pieces.flatMap((piece) => (piece.length <= max ? [piece] : piece.match(new RegExp(`[\\s\\S]{1,${max}}`, "g")) ?? []));
}
