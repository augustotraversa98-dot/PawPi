// What the transcription proxy accepts: M4A/MP4 or WAV, small, and short. The length is read from the file's own header
// (never from what the client says); a file whose length cannot be read is refused. A header can lie, so the length is the
// longest of every claim the file makes (M4A: movie header, track headers, sample tables) and a WAV byte rate is only
// believed when it matches its own format fields; the size cap is the hard bound, and the provider's measured duration is
// checked again afterwards.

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

/** Every box of this type between start and end. */
function findBoxes(buffer, type, start, end) {
  const found = [];
  for (let at = start; ; ) {
    const box = findBox(buffer, type, at, end);
    if (!box) return found;
    found.push(box);
    at = box.end;
  }
}

/** A full box's (version, timescale, duration) for mvhd and mdhd, which share the layout. */
function headerSeconds(buffer, box) {
  const long = buffer.readUInt8(box.start) === 1;
  if (box.start + (long ? 32 : 20) > box.end) return null;
  const timescale = buffer.readUInt32BE(box.start + (long ? 20 : 12));
  const duration = long ? Number(buffer.readBigUInt64BE(box.start + 24)) : buffer.readUInt32BE(box.start + 16);
  return timescale > 0 ? { timescale, seconds: duration / timescale } : null;
}

// A track's real length: the sample table's timings (stts) added up, plus any samples stsz lists past the end of stts at the
// last timing. Decoders play the samples the tables list, so this is the length the provider hears and bills, whatever
// the mvhd/mdhd headers claim.
function trackSeconds(buffer, trak) {
  const mdia = findBox(buffer, "mdia", trak.start, trak.end);
  const mdhd = mdia && findBox(buffer, "mdhd", mdia.start, mdia.end);
  const header = mdhd && headerSeconds(buffer, mdhd);
  if (!header) return 0;
  let seconds = header.seconds;
  const minf = findBox(buffer, "minf", mdia.start, mdia.end);
  const stbl = minf && findBox(buffer, "stbl", minf.start, minf.end);
  const stts = stbl && findBox(buffer, "stts", stbl.start, stbl.end);
  if (stts && stts.start + 8 <= stts.end) {
    const entries = buffer.readUInt32BE(stts.start + 4);
    let ticks = 0;
    let samples = 0;
    let lastDelta = 0;
    for (let i = 0, at = stts.start + 8; i < entries && at + 8 <= stts.end; i++, at += 8) {
      const count = buffer.readUInt32BE(at);
      lastDelta = buffer.readUInt32BE(at + 4);
      ticks += count * lastDelta;
      samples += count;
    }
    const stsz = findBox(buffer, "stsz", stbl.start, stbl.end);
    if (stsz && stsz.start + 12 <= stsz.end) {
      const listed = buffer.readUInt32BE(stsz.start + 8);
      if (listed > samples) ticks += (listed - samples) * lastDelta;
    }
    seconds = Math.max(seconds, ticks / header.timescale);
  }
  return seconds;
}

function mp4Seconds(buffer) {
  // A fragmented file keeps its samples outside the tables read below; phones do not record those for a voice note.
  if (findBox(buffer, "moof", 0, buffer.length)) return null;
  const moov = findBox(buffer, "moov", 0, buffer.length);
  const mvhd = moov && findBox(buffer, "mvhd", moov.start, moov.end);
  const header = mvhd && headerSeconds(buffer, mvhd);
  if (!header) return null;
  // The longest of what the movie header claims and what each track really holds.
  let seconds = header.seconds;
  for (const trak of findBoxes(buffer, "trak", moov.start, moov.end)) seconds = Math.max(seconds, trackSeconds(buffer, trak));
  return seconds > 0 ? seconds : null;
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
