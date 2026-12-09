// What the transcription proxy accepts: M4A/MP4 or WAV, small, and short. The length is read from the file's own header
// (never from what the client says); a file whose length cannot be read is refused. A header can lie, so the size cap is
// the hard bound and the provider's measured duration is checked again afterwards.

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

function wavSeconds(buffer) {
  let byteRate = 0;
  for (let at = 12; at + 8 <= buffer.length; ) {
    const size = buffer.readUInt32LE(at + 4);
    if (tag(buffer, at) === "fmt " && at + 20 <= buffer.length) byteRate = buffer.readUInt32LE(at + 16);
    if (tag(buffer, at) === "data") {
      // The bytes really there, whatever the header claims.
      const bytes = buffer.length - at - 8;
      return byteRate > 0 && bytes > 0 ? bytes / byteRate : null;
    }
    at += 8 + size + (size % 2);
  }
  return null;
}

/** The first box of this type between start and end: { start, end } of its content, or null. */
function findBox(buffer, type, start, end) {
  for (let at = start; at + 8 <= end; ) {
    let size = buffer.readUInt32BE(at);
    let header = 8;
    if (size === 1) {
      if (at + 16 > end) return null;
      size = Number(buffer.readBigUInt64BE(at + 8));
      header = 16;
    } else if (size === 0) {
      size = end - at;
    }
    if (size < header || at + size > end) return null;
    if (tag(buffer, at + 4) === type) return { start: at + header, end: at + size };
    at += size;
  }
  return null;
}

function mp4Seconds(buffer) {
  const moov = findBox(buffer, "moov", 0, buffer.length);
  const mvhd = moov && findBox(buffer, "mvhd", moov.start, moov.end);
  if (!mvhd) return null;
  const version = buffer.readUInt8(mvhd.start);
  const long = version === 1;
  if (mvhd.start + (long ? 32 : 20) > mvhd.end) return null;
  const timescale = buffer.readUInt32BE(mvhd.start + (long ? 20 : 12));
  const duration = long ? Number(buffer.readBigUInt64BE(mvhd.start + 24)) : buffer.readUInt32BE(mvhd.start + 16);
  return timescale > 0 && duration > 0 ? duration / timescale : null;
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
