// A question read aloud (MP3 bytes from /api/smart-entry/speak): written to the cache, played, then deleted. Shared by
// Quick add's follow-up card and onboarding by voice. Any failure is silent: the question is always on screen too.
//   current: a ref that holds what is playing, so the caller can stop it.

// Plays one MP3 from memory: written to the cache, played, then deleted. Any failure is silent (the text is on screen).
export async function playQuestion(bytes, current) {
  try {
    const { File, Paths } = require("expo-file-system");
    const { Audio } = require("expo-av");
    const file = new File(Paths.cache, `pawpi-question-${Date.now()}.mp3`);
    file.write(bytes);
    await Audio.setAudioModeAsync({ allowsRecordingIOS: false, playsInSilentModeIOS: true });
    const { sound } = await Audio.Sound.createAsync({ uri: file.uri }, { shouldPlay: true });
    current.current = { sound, file };
    sound.setOnPlaybackStatusUpdate((status) => {
      if (status?.didJustFinish) stopQuestion(current);
    });
  } catch {
    // no sound: the question is on screen
  }
}

export function stopQuestion(current) {
  const playing = current.current;
  current.current = null;
  if (!playing) return;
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
}
