// Length of an ISO base media file (M4A, MP4, QuickTime MOV) read from its own boxes, never from what a client says.
//
// A header can lie: a file can claim a few seconds in its movie header (mvhd) while its sample tables hold minutes, and a
// decoder plays (and a provider bills, and a viewer watches) the samples the tables list. So the length is the LONGEST of
// every claim the file makes: the movie header, each track header (mdhd), and each track's sample timings (stts, plus any
// samples stsz lists past the end of stts). A fragmented file (moof) keeps samples outside those tables, so it is refused.

const tag = (buffer, offset) => buffer.toString("latin1", offset, offset + 4);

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

export function mp4Seconds(buffer) {
  // A fragmented file keeps its samples outside the tables read below; phones do not record those.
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

/** The length in seconds of an ISO media buffer, or null when it cannot be read (not ISO media, truncated, fragmented). */
export function isoMediaSeconds(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) return null;
  try {
    return mp4Seconds(buffer);
  } catch {
    return null;
  }
}
