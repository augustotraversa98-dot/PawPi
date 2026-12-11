// The microphone as a live stream of samples (react-native-audio-api's AudioRecorder), or null.
//
// Live voice needs the native audio module, which only app builds from 2026-12 on contain. An over-the-air update can run
// this JavaScript on an older build, so presence is asked first (TurboModuleRegistry.get answers null for a missing
// module) and the package's JavaScript, which throws without its native half, is only required after that. Null → the
// app records a file and sends it, exactly as before.

export const LIVE_SAMPLE_RATE = 16000;
// 100 ms of audio per message: inside AssemblyAI's 50–1000 ms window, and the latency it recommends.
export const LIVE_BUFFER_LENGTH = 1600;

export function loadLiveAudio() {
  try {
    const { TurboModuleRegistry } = require("react-native");
    if (!TurboModuleRegistry?.get?.("AudioAPIModule")) return null;
    const audio = require("react-native-audio-api");
    if (typeof audio?.AudioRecorder !== "function" || !audio?.AudioManager) return null;
    return audio;
  } catch {
    return null;
  }
}

/** Float samples (-1…1) → 16-bit little-endian PCM bytes, what the socket expects (encoding pcm_s16le). */
export function floatToPcm16(samples) {
  const length = samples?.length ?? 0;
  const out = new DataView(new ArrayBuffer(length * 2));
  for (let i = 0; i < length; i += 1) {
    const s = Math.max(-1, Math.min(1, Number(samples[i]) || 0));
    out.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return out.buffer;
}
