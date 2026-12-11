// What the transcription proxy accepts: M4A/MP4 or WAV, small, and short. The length is read from the file's own header
// (never from what the client says); a file whose length cannot be read is refused. A header can lie, so the length is the
// longest of every claim the file makes (M4A: movie header, track headers, sample tables) and a WAV byte rate is only
// believed when it matches its own format fields; the size cap is the hard bound, and the provider's measured duration is
// checked again afterwards.

import { mp4Seconds } from "@/app/api/utils/isoMediaLength";

export const MAX_AUDIO_BYTES = 3 * 1024 * 1024; // 60 s of AAC is about 1 MB; 60 s of 16 kHz mono WAV about 1.9 MB
export const MAX_AUDIO_SECONDS = 60;
export const MIN_AUDIO_SECONDS_SETTING = 10;

/** The cap on one take: SMART_ENTRY_MAX_AUDIO_SECONDS (10–60, whole seconds) or 60. Lower it to spend fewer credits. */
export function maxAudioSeconds() {
  const raw = Number(process.env.SMART_ENTRY_MAX_AUDIO_SECONDS);
  if (!Number.isInteger(raw)) return MAX_AUDIO_SECONDS;
  return Math.min(MAX_AUDIO_SECONDS, Math.max(MIN_AUDIO_SECONDS_SETTING, raw));
}
// Recorders round up: a "60 second" take can measure a little over.
export const DURATION_SLACK_SECONDS = 2;

const tag = (buffer, offset) => buffer.toString("latin1", offset, offset + 4);

// The WAV "fmt " fields the provider decodes with. A header can claim a huge byte rate so that minutes of audio read as
// seconds here, while the provider plays the samples at their real rate (and bills every minute). The byte rate is only
// believed when it is exactly what the sample rate, channels and sample size imply, inside the range a phone records.
const WAV_FORMATS = new Set([1, 3, 0xfffe]); // PCM, IEEE float, extensible
function wavByteRate(buffer, at, size) {
  if (size < 16 || at + 8 + 16 > buffer.length) return 0;
  const f = at + 8;
  const format = buffer.readUInt16LE(f);
  const channels = buffer.readUInt16LE(f + 2);
  const sampleRate = buffer.readUInt32LE(f + 4);
  const byteRate = buffer.readUInt32LE(f + 8);
  const blockAlign = buffer.readUInt16LE(f + 12);
  const bits = buffer.readUInt16LE(f + 14);
  if (!WAV_FORMATS.has(format)) return 0;
  if (channels < 1 || channels > 2) return 0;
  if (sampleRate < 8000 || sampleRate > 48000) return 0;
  if (![8, 16, 24, 32].includes(bits)) return 0;
  if (blockAlign !== (channels * bits) / 8) return 0;
  if (byteRate !== sampleRate * blockAlign) return 0;
  return byteRate;
}

function wavSeconds(buffer) {
  let byteRate = 0;
  for (let at = 12; at + 8 <= buffer.length; ) {
    const size = buffer.readUInt32LE(at + 4);
    if (tag(buffer, at) === "fmt ") byteRate = wavByteRate(buffer, at, size);
    if (tag(buffer, at) === "data") {
      // The bytes really there, whatever the header claims.
      const bytes = buffer.length - at - 8;
      return byteRate > 0 && bytes > 0 ? bytes / byteRate : null;
    }
    at += 8 + size + (size % 2);
  }
  return null;
}

/** { mime, extension, seconds } for a supported file, or null (unknown type, or a length that cannot be read). */
export function inspectAudio(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) return null;
  try {
    if (tag(buffer, 0) === "RIFF" && tag(buffer, 8) === "WAVE") {
      const seconds = wavSeconds(buffer);
      return seconds ? { mime: "audio/wav", extension: "wav", seconds } : null;
    }
    if (tag(buffer, 4) === "ftyp") {
      const seconds = mp4Seconds(buffer);
      return seconds ? { mime: "audio/mp4", extension: "m4a", seconds } : null;
    }
  } catch {
    return null; // a truncated or malformed header
  }
  return null;
}
