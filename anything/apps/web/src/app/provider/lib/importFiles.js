// The files a clinic drops on the importer: which of them we can read, and what is inside a .zip.
//
// A zip is opened HERE, in the browser, and only the CSV and Excel files in it are uploaded, each on its own. So a folder
// with 2 GB of X-rays costs nothing, and the server never unpacks an archive somebody sent it.

const TYPES = {
  csv: "text/csv",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
export const MAX_FILE_BYTES = 25 * 1024 * 1024; // what the server takes of one file

const extension = (name) => /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? "";
const readable = (name) => Object.hasOwn(TYPES, extension(name));
const baseName = (path) => path.split(/[\\/]/).pop();
// What a Mac or Windows adds on its own: nobody misses it.
const isClutter = (path) => /(^|\/)(__MACOSX\/|\.|thumbs\.db$|desktop\.ini$)/i.test(path);

const viewOf = async (blob) => new DataView(await blob.arrayBuffer());

/** A name in a zip. It should say whether it is UTF-8; a Mac's never does, so the bytes decide. */
function textOf(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** The entries of a zip, from the directory at its end: nothing is unpacked. Throws when it is not a zip we can read. */
async function zipEntries(file) {
  const tailAt = Math.max(0, file.size - 66000);
  const tail = await viewOf(file.slice(tailAt));
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error("not_a_zip"); // i18n-ok: never shown
  const count = tail.getUint16(end + 10, true);
  const start = tail.getUint32(end + 16, true);
  // Over 4 GB or 65,535 files the sizes are kept elsewhere.
  if (start === 0xffffffff || count === 0xffff) throw new Error("zip64"); // i18n-ok: never shown
  const directory = await viewOf(file.slice(start, start + tail.getUint32(end + 12, true)));
  const entries = [];
  for (let at = 0, n = 0; n < count; n += 1) {
    const [nameLength, extraLength, commentLength] = [28, 30, 32].map((offset) => directory.getUint16(at + offset, true));
    const bytes = new Uint8Array(directory.buffer, at + 46, nameLength);
    entries.push({
      path: textOf(bytes).normalize("NFC"),
      locked: Boolean(directory.getUint16(at + 8, true) & 1),
      method: directory.getUint16(at + 10, true),
      packed: directory.getUint32(at + 20, true),
      size: directory.getUint32(at + 24, true),
      at: directory.getUint32(at + 42, true),
    });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function unpack(file, entry) {
  const header = await viewOf(file.slice(entry.at, entry.at + 30));
  const from = entry.at + 30 + header.getUint16(26, true) + header.getUint16(28, true);
  const packed = file.slice(from, from + entry.packed);
  const stream = entry.method === 0 ? packed.stream() : packed.stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const parts = [];
  let size = 0;
  for (const reader = stream.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_FILE_BYTES) {
      await reader.cancel();
      throw new Error("too_big"); // i18n-ok: never shown. A zip can lie about what it unpacks to.
    }
    parts.push(value);
  }
  const name = baseName(entry.path);
  return new File(parts, name, { type: TYPES[extension(name)] });
}

/**
 * Everything dropped, sorted into what we can read and what we cannot:
 * { files: File[], left: [{ name, why: "kind" | "empty" | "big" | "locked" | "broken" }] }
 */
export async function sortFiles(dropped) {
  const files = [];
  const left = [];
  for (const file of dropped) {
    if (extension(file.name) !== "zip") {
      if (!readable(file.name)) left.push({ name: file.name, why: "kind" });
      else if (file.size === 0) left.push({ name: file.name, why: "empty" });
      else if (file.size > MAX_FILE_BYTES) left.push({ name: file.name, why: "big" });
      else files.push(file);
      continue;
    }
    const entries = await zipEntries(file).catch(() => null);
    if (!entries) {
      left.push({ name: file.name, why: "broken" });
      continue;
    }
    for (const entry of entries.filter(({ path }) => !path.endsWith("/") && !isClutter(path))) {
      const name = baseName(entry.path);
      if (!readable(name)) left.push({ name, why: "kind" });
      else if (entry.size === 0) left.push({ name, why: "empty" });
      else if (entry.locked) left.push({ name, why: "locked" });
      else if (entry.size > MAX_FILE_BYTES) left.push({ name, why: "big" });
      else {
        const unpacked = await unpack(file, entry).catch(() => null);
        if (unpacked) files.push(unpacked);
        else left.push({ name, why: "broken" });
      }
    }
  }
  return { files, left };
}
