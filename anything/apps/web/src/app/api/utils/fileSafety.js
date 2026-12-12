// fileSafety — checks the bytes of a private upload (vet documents, health photos, chat files) before it is stored.
//
// Two checks, both on what the server actually received, never on what the sender declared:
//   1. The file really is the type it claims: a PDF starts with "%PDF-", a JPEG with FF D8 FF, and so on. A renamed
//      program or web page is refused.
//   2. A PDF carries no active content. PDFs can embed scripts, launch commands, attached files, forms that submit
//      data, or links that open other files. A lab result or a prescription needs none of that, so a PDF that has any
//      of it is refused. Compressed parts of the PDF (Flate streams, where an object stream can hide a script) are
//      unpacked and checked too, and a locked (encrypted) PDF is refused because its contents cannot be checked
//      (Claude cannot read it either).
//
// This is not an antivirus. It stops the ways a PDF or a disguised file can act on a device that opens it; a photo
// that is really a photo cannot. Files stay in the private bucket and are only served by short-lived signed links.

import { inflateSync } from "node:zlib";

const ascii = (bytes, from, to) => Buffer.from(bytes.subarray(from, to)).toString("latin1");
const startsWith = (bytes, ...values) => values.every((v, i) => bytes[i] === v);

export const SIGNATURES = {
  "application/pdf": (b) => ascii(b, 0, 1024).includes("%PDF-"),
  "image/jpeg": (b) => startsWith(b, 0xff, 0xd8, 0xff),
  "image/png": (b) => startsWith(b, 0x89, 0x50, 0x4e, 0x47),
  "image/webp": (b) => ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP",
  "image/gif": (b) => ascii(b, 0, 4) === "GIF8",
  "image/heic": (b) => ascii(b, 4, 8) === "ftyp",
  "image/heif": (b) => ascii(b, 4, 8) === "ftyp",
};

// Names that make a PDF do something when it is opened or clicked. Matched as whole PDF names (`/JS` but not `/JSX`).
const ACTIVE_PDF_NAMES = [
  "JavaScript",
  "JS",
  "Launch",
  "EmbeddedFile",
  "EmbeddedFiles",
  "RichMedia",
  "XFA",
  "SubmitForm",
  "ImportData",
  "GoToE",
  "GoToR",
];
const ACTIVE_PDF_RE = new RegExp(`/(?:${ACTIVE_PDF_NAMES.join("|")})(?![A-Za-z0-9#_.-])`);

// Limits that keep the check itself cheap: a "zip bomb" stream cannot make the server unpack gigabytes.
const MAX_INFLATED_STREAM_BYTES = 20 * 1024 * 1024;
const MAX_INFLATED_TOTAL_BYTES = 60 * 1024 * 1024;

// PDF names may spell letters as #xx (`/J#61vaScript` is `/JavaScript`); undo that before matching.
const decodeNames = (text) => text.replace(/#([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

const hasActiveContent = (text) => ACTIVE_PDF_RE.test(decodeNames(text));

/**
 * @param {Uint8Array} bytes
 * @returns {null | { code: "pdf_locked" | "pdf_active_content" | "pdf_unreadable" }}
 */
export function inspectPdf(bytes) {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = buffer.toString("latin1");
  if (/\/Encrypt(?![A-Za-z0-9])/.test(decodeNames(text))) return { code: "pdf_locked" };
  if (hasActiveContent(text)) return { code: "pdf_active_content" };

  // Unpack every compressed stream and look inside it too.
  const streamRe = /stream\r?\n/g;
  let inflatedTotal = 0;
  let match;
  while ((match = streamRe.exec(text)) !== null) {
    const start = match.index + match[0].length;
    const end = text.indexOf("endstream", start);
    if (end === -1) break;
    streamRe.lastIndex = end + 9;
    const dict = text.slice(Math.max(0, match.index - 400), match.index);
    const isObjectStream = /\/Type\s*\/ObjStm/.test(dict);
    if (!/\/FlateDecode/.test(dict)) {
      // An object stream holds PDF objects (where a script could sit); one we cannot unpack cannot be checked.
      if (isObjectStream) return { code: "pdf_unreadable" };
      continue;
    }
    let inflated;
    try {
      inflated = inflateSync(buffer.subarray(start, end), { maxOutputLength: MAX_INFLATED_STREAM_BYTES });
    } catch {
      if (isObjectStream) return { code: "pdf_unreadable" };
      continue; // a damaged image or font stream holds no actions
    }
    inflatedTotal += inflated.byteLength;
    if (inflatedTotal > MAX_INFLATED_TOTAL_BYTES) return { code: "pdf_unreadable" };
    // Only dictionaries can trigger actions; page drawing and image data are skipped quickly by the regex.
    if (hasActiveContent(inflated.toString("latin1"))) return { code: "pdf_active_content" };
  }
  return null;
}

/**
 * Checks an upload's bytes against its validated type.
 * @returns {null | { status: number, code: string, error: string }} null when the file is safe to store.
 */
export function checkFileBytes(bytes, mime) {
  const signature = SIGNATURES[mime];
  if (!signature) return null; // CSV / spreadsheets: plain data, served as downloads, never opened by the app
  if (!bytes || bytes.byteLength === 0 || !signature(bytes)) {
    return { status: 400, code: "file_type", error: "Unsupported file type" };
  }
  if (mime === "application/pdf") {
    const problem = inspectPdf(bytes);
    if (problem) return { status: 422, code: problem.code, error: "This PDF can't be accepted" };
  }
  return null;
}
