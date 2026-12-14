// Turning an uploaded export into rows. CSV and spreadsheets only, for now — that is what OKVet, MyVet, Vetter and a
// vet's own spreadsheet produce, and it is the path that has to be right first. PDFs and photographs of a paper
// history go through the existing AI document reader, next.
//
// SAFETY. A spreadsheet is attacker-controlled: anyone who can create a business can upload one, and the SheetJS
// parser has published flaws reachable from a crafted file (prototype pollution, a regex DoS). So a sheet is read in
// utils/enrichment/isolatedSheet.js — a short-lived worker thread with its own realm, time limit and memory ceiling,
// which hands back plain values only. Nothing here parses a sheet in the web server's own realm.
//
// Both parsers are LAZY-imported, so this module stays import-safe in CI and the parsers are only loaded when a file
// is really being read.

import { createSignedMediaUrl, parsePrivateMediaKey } from "@/app/api/utils/mediaAccess";
import { readSheetIsolated } from "@/app/api/utils/enrichment/isolatedSheet";
import { guessMapping } from "@/app/api/utils/clinicImportMapping";
import { IMPORT_LIMITS } from "@/app/api/utils/clinicImportMapping";

// Keys a hostile file must never set on a row object. The spreadsheet worker already drops these; the CSV parser
// builds plain objects by assignment, so the same list is applied here.
const BLOCKED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** The 27 characters cp1252 puts in 0x80-0x9F, where Latin-1 has control codes. */
const CP1252_HIGH = "\u20AC\u0081\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u008D\u017D\u008F\u0090\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u009D\u017E\u0178";
const CP1252_BYTE = new Map([...CP1252_HIGH].map((ch, i) => [ch, 0x80 + i]));
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true });
/** Ã, Â or Ð followed by anything is how UTF-8 read as cp1252 always looks. Nothing Spanish is written that way. */
const MOJIBAKE_HINT = /[\u00C3\u00C2\u00D0][\u0080-\u00BF\u2000-\u20AC\u0152\u0153\u0160\u0161\u0178\u017D\u017E\u0192\u02C6\u02DC\u2122]/;

/**
 * "Elena RoldÃ¡n" → "Elena Roldán".
 *
 * A clinic's own system wrote UTF-8 and read it back as Windows-1252 years ago, so the mangled spelling is what is
 * REALLY in the file — the bytes are valid, there is nothing to fix at the decoding step. It matters beyond looks:
 * "Elena RoldÃ¡n" and "Elena Roldán" are two rows of one person, and un-mangled they group onto one client.
 *
 * Only ever applied when the mangled text turns back into valid UTF-8, so ordinary text is left exactly as written.
 */
export function repairMojibake(text) {
  if (typeof text !== "string" || !MOJIBAKE_HINT.test(text)) return text;
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    const code = text.codePointAt(i);
    if (code <= 0xff) bytes[i] = code;
    else if (CP1252_BYTE.has(text[i])) bytes[i] = CP1252_BYTE.get(text[i]);
    else return text; // a character cp1252 cannot hold: this was never 1252 in the first place
  }
  try {
    const repaired = STRICT_UTF8.decode(bytes);
    return repaired.includes("\uFFFD") ? text : repaired;
  } catch {
    return text; // not UTF-8 underneath: leave the vet's text alone
  }
}

/**
 * One cell, made safe to store.
 * A NUL byte or a lone surrogate is legal in a CSV and legal in a JS string, but Postgres REJECTS either inside jsonb
 * ("unsupported Unicode escape sequence"). Unfixed, one stray byte in one cell of a 4,000-row export fails the whole
 * import with a 500 the vet cannot act on. The cell is also capped: the file itself is kept forever, so the row we
 * store is a working copy, not the archive.
 */
function cleanCell(value) {
  if (value === null || value === undefined) return value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  return repairMojibake(String(value))
    .replace(/\u0000/g, "")
    // An unpaired surrogate survives JSON.stringify and then breaks the insert the same way.
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/g, "")
    .replace(/(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "$1")
    .slice(0, IMPORT_LIMITS.maxCellChars);
}

/** A parsed row, with its keys and values made safe. Row objects are rebuilt, never patched in place. */
function cleanRow(row) {
  const out = {};
  for (const key of Object.keys(row ?? {})) {
    if (BLOCKED_KEYS.has(key)) continue;
    const name = cleanCell(key);
    if (typeof name !== "string" || !name) continue;
    out[name.slice(0, 200)] = cleanCell(row[key]);
  }
  return out;
}

export const PARSE_LIMITS = Object.freeze({
  maxBytes: 25 * 1024 * 1024, // the business-file upload cap
  fetchTimeoutMs: 30000,
  maxRows: IMPORT_LIMITS.maxRows,
  // What the file is allowed to become once unpacked. An .xlsx is a zip, and a small one can be built to unpack to
  // hundreds of megabytes: a 0.4 MB file was measured using ~440 MB of the worker's heap. The worker's own memory
  // ceiling caught that one and died cleanly, but a death is still a file that beat us, and a bigger one would cost
  // more. The zip SAYS how big each part will be, so the cheapest check is to read that and refuse first.
  maxInflatedBytes: 200 * 1024 * 1024,
});

/**
 * What a zip claims it will unpack to, read from its own central directory, or null when this is not a readable zip.
 *
 * Only the sizes are read, nothing is decompressed. A zip ends with an End Of Central Directory record, which says
 * where the directory starts; each entry there carries its uncompressed size. A file that lies about them cannot lie
 * downwards for long — the worker's memory ceiling is still behind this — but one that declares a bomb is refused
 * before a parser ever touches it.
 */
export function declaredInflatedBytes(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The EOCD is at the end, after a comment of up to 64 KiB. Scan back for its signature.
  const from = Math.max(0, bytes.byteLength - 66560);
  let eocd = -1;
  for (let i = bytes.byteLength - 22; i >= from; i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const entries = view.getUint16(eocd + 10, true);
  let at = view.getUint32(eocd + 16, true);
  let total = 0;
  for (let n = 0; n < entries; n += 1) {
    if (at + 46 > bytes.byteLength || view.getUint32(at, true) !== 0x02014b50) return null;
    total += view.getUint32(at + 24, true); // uncompressed size
    const nameLen = view.getUint16(at + 28, true);
    const extraLen = view.getUint16(at + 30, true);
    const commentLen = view.getUint16(at + 32, true);
    at += 46 + nameLen + extraLen + commentLen;
  }
  return total;
}

/** A workbook saved with a password: a compound file (D0 CF 11 E0) carrying an "EncryptedPackage" stream. */
export function isPasswordProtected(bytes) {
  if (!bytes || bytes.length < 8) return false;
  if (!(bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0)) return false;
  const needle = "EncryptedPackage";
  const window = bytes.subarray(0, Math.min(bytes.length, 8192));
  // The stream name is UTF-16LE in the directory: every other byte is zero.
  for (let i = 0; i + needle.length * 2 <= window.length; i += 1) {
    let hit = true;
    for (let j = 0; j < needle.length; j += 1) {
      if (window[i + j * 2] !== needle.charCodeAt(j) || window[i + j * 2 + 1] !== 0) {
        hit = false;
        break;
      }
    }
    if (hit) return true;
  }
  return false;
}

/**
 * What the BYTES say the file is, whatever it is called: "pdf", "image", "zip" or null.
 *
 * A clinic renames things. A PDF called .xlsx and a photo called .csv both used to parse into rows of nonsense — 40
 * "empty rows" instead of one honest sentence — so the name alone is not enough.
 */
export function sniffKind(bytes) {
  if (!bytes || bytes.length < 4) return null;
  const [a, b, c, d] = bytes;
  if (a === 0x25 && b === 0x50 && c === 0x44 && d === 0x46) return "pdf"; // %PDF
  if (a === 0xff && b === 0xd8 && c === 0xff) return "image"; // JPEG
  if (a === 0x89 && b === 0x50 && c === 0x4e && d === 0x47) return "image"; // PNG
  if (a === 0x47 && b === 0x49 && c === 0x46) return "image"; // GIF
  // A .xlsx IS a zip, so a zip only tells us something when the name did not say xlsx; the caller decides.
  if (a === 0x50 && b === 0x4b && (c === 0x03 || c === 0x05 || c === 0x07)) return "zip";
  return null;
}

/** csv | xlsx | pdf | image | unknown, from the filename first and the mime type second. */
export function detectImportKind({ filename, mimeType } = {}) {
  const name = String(filename || "").toLowerCase();
  const mime = String(mimeType || "").toLowerCase();
  if (name.endsWith(".csv") || mime.includes("csv")) return "csv";
  if (name.endsWith(".xlsx") || name.endsWith(".xls") || mime.includes("spreadsheet") || mime.includes("excel")) {
    return "xlsx";
  }
  if (name.endsWith(".pdf") || mime.includes("pdf")) return "pdf";
  if (/\.(jpe?g|png|heic|heif|webp)$/.test(name) || mime.startsWith("image/")) return "image";
  return "unknown";
}

/** The bytes of a business's own private object, or null. The key must be one this app issued for THIS provider. */
export async function readImportBytes(key, providerId) {
  const parsed = parsePrivateMediaKey(key);
  if (!parsed?.providerId || String(parsed.providerId) !== String(providerId)) return null;
  const url = await createSignedMediaUrl(key, 60);
  const response = await fetch(url, { signal: AbortSignal.timeout(PARSE_LIMITS.fetchTimeoutMs) });
  if (!response?.ok) return null;
  const length = Number(response.headers.get("content-length"));
  if (Number.isFinite(length) && length > PARSE_LIMITS.maxBytes) return null;
  const bytes = new Uint8Array(await response.arrayBuffer());
  return bytes.byteLength > 0 && bytes.byteLength <= PARSE_LIMITS.maxBytes ? bytes : null;
}

/**
 * The file's text. UTF-16 by its byte-order mark, then strict UTF-8, then Windows-1252.
 *
 * An export written by an older Excel on Windows is Latin-1, and decoding it as UTF-8 turns "Muñoz" into "Mu?oz" —
 * a name, silently corrupted, in a medical record. So the encoding has to be decided, not assumed.
 *
 * It is decided by DECODING STRICTLY, not by looking for U+FFFD in the result. A clinic's export can legitimately
 * contain U+FFFD, because the system before it already lost those characters; a real file of ours had five such
 * cells, and the old check read them as proof that the file was not UTF-8, re-read the whole thing as Windows-1252
 * and turned every "Próxima dosis" into "PrÃ³xima dosis" — a column that then matched no field, so every next-dose
 * date in the file was dropped. Strict decoding cannot make that mistake: the bytes of U+FFFD (EF BF BD) are valid
 * UTF-8 and survive, while a real Latin-1 byte makes the decoder throw and we fall back.
 */
function decodeText(bytes) {
  if (bytes.length >= 2) {
    const [b0, b1] = bytes;
    if ((b0 === 0xff && b1 === 0xfe) || (b0 === 0xfe && b1 === 0xff)) {
      try {
        return new TextDecoder(b0 === 0xff ? "utf-16le" : "utf-16be").decode(bytes);
      } catch {
        /* fall through to the byte encodings */
      }
    }
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // windows-1252 maps every byte, so this cannot fail.
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

async function parseCsv(bytes) {
  const Papa = (await import("papaparse")).default;
  // A vet's CSV out of Excel is often Windows-1252 and semicolon-separated: decodeText handles the encoding and
  // papaparse works the delimiter out itself.
  const text = decodeText(bytes);
  const parsed = Papa.parse(text.replace(/^﻿/, ""), {
    header: true,
    skipEmptyLines: "greedy",
    preview: PARSE_LIMITS.maxRows + 1,
  });
  const rows = (Array.isArray(parsed?.data) ? parsed.data : []).map(cleanRow);
  const rawHeaders = Array.isArray(parsed?.meta?.fields)
    ? parsed.meta.fields.filter(Boolean)
    : Object.keys(rows[0] ?? {});
  const headers = rawHeaders
    .filter((h) => !BLOCKED_KEYS.has(h))
    .map((h) => cleanCell(h)?.slice(0, 200))
    .filter(Boolean);
  return { headers, rows };
}

/** How far down a sheet a header row may hide, under a clinic's name, a date or a blank line. */
const HEADER_SEARCH_ROWS = 15;

const cellText = (value) => (value === null || value === undefined ? "" : String(value).trim());

/**
 * Which row of a sheet holds the column names.
 *
 * A real export from an old system opened with "VETERINARIA … S.R.L." in row 1, a date in row 2, nothing in row 3 and
 * the headers in row 4. Reading row 1 as the headers made every one of its 150 rows come back empty: the import said
 * "150 empty rows" about a file that was perfectly good. So the header row is CHOSEN: of the first rows, the one whose
 * cells name the most fields we know (utils/clinicImportMapping.js), and a title line names none.
 */
const DATA_SHAPED = [
  /^\d{1,4}[/.\-]\d{1,2}[/.\-]\d{1,4}$/, // a date, written any of the five ways a clinic writes it
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/, // an e-mail address
  /^[+(]?[\d][\d\s().\-]{6,}$/, // a telephone number
  /^\d{4,}$/, // a document number, a microchip, an id
  /^\$?\s?-?\d{1,3}([.,]\d{3})*([.,]\d+)?$/, // money or a weight
];

/**
 * Does this row hold VALUES rather than column names?
 *
 * A file exported with no header row at all used to have its first patient read as the column names: "Bordetella"
 * became a phone column and the vet's 24 records were imported as nonsense. A cell that is a date, an e-mail, a
 * phone number or a bare amount is data, and column names are never any of those.
 */
export function looksLikeDataRow(cells = []) {
  const filled = cells.map(cellText).filter(Boolean);
  if (filled.length < 2) return false;
  const dataish = filled.filter((c) => DATA_SHAPED.some((re) => re.test(c))).length;
  return dataish >= 2 || dataish / filled.length >= 0.34;
}

export function findHeaderRow(rows = []) {
  let best = { index: 0, score: -1, filled: 0 };
  for (let i = 0; i < Math.min(rows.length, HEADER_SEARCH_ROWS); i += 1) {
    const cells = (rows[i] ?? []).map(cellText);
    const filled = cells.filter(Boolean).length;
    if (filled < 2) continue;
    // Only a row of short labels can be a header row; a row of sentences, or of values, is data.
    if (cells.some((c) => c.length > 120)) continue;
    if (looksLikeDataRow(cells)) continue;
    const { mapping } = guessMapping(cells.filter(Boolean));
    const score = Object.keys(mapping ?? {}).length;
    if (score > best.score || (score === best.score && filled > best.filled)) best = { index: i, score, filled };
  }
  return best.score <= 0 ? 0 : best.index;
}

/** One sheet's rows of cells → objects keyed by its own header row. */
function sheetToObjects(rows = []) {
  const headerIndex = findHeaderRow(rows);
  const headers = (rows[headerIndex] ?? []).map((c, i) => cellText(c) || `col_${i + 1}`);
  const out = [];
  for (const row of rows.slice(headerIndex + 1)) {
    const object = {};
    headers.forEach((header, i) => {
      if (BLOCKED_KEYS.has(header)) return;
      const value = row?.[i];
      if (value === null || value === undefined || value === "") return;
      object[header.slice(0, 200)] = value;
    });
    if (Object.keys(object).length > 0) out.push(object);
  }
  return { headers: headers.filter((h) => !BLOCKED_KEYS.has(h)), rows: out };
}

async function parseSheet(bytes) {
  // EVERY sheet, as rows of cells: a clinic that splits Clientes / Consultas / Vacunas across three sheets used to
  // have the last two ignored in silence. One row past the cap, so "there were more" is a fact rather than a guess
  // (the cap used to be applied first, which made `truncated` permanently false and cut 6,000 rows to 5,000).
  const result = await readSheetIsolated(Buffer.from(bytes), { maxRows: PARSE_LIMITS.maxRows + 1, matrix: true });
  const sheets = Array.isArray(result?.sheets) ? result.sheets : [];
  const headers = [];
  const rows = [];
  for (const sheet of sheets) {
    const part = sheetToObjects(Array.isArray(sheet?.rows) ? sheet.rows : []);
    for (const header of part.headers) if (header && !headers.includes(header)) headers.push(header);
    for (const row of part.rows) {
      rows.push(cleanRow(row));
      if (rows.length > PARSE_LIMITS.maxRows) return { headers, rows };
    }
  }
  return { headers, rows };
}

/**
 * An uploaded file → { kind, headers, rows, error }.
 * FAILS SOFT: a file we cannot read comes back as an error for the panel to show, never as a thrown 500. The rows are
 * plain objects keyed by the file's own headers — the mapping work (utils/clinicImportMapping.js) does the rest.
 */
export async function parseImportFile({ bytes, filename, mimeType } = {}) {
  const kind = detectImportKind({ filename, mimeType });
  if (kind === "pdf" || kind === "image") {
    return { kind, headers: [], rows: [], error: "kind_not_supported_yet" };
  }
  if (kind === "unknown") return { kind, headers: [], rows: [], error: "kind_unknown" };
  if (!bytes || bytes.byteLength === 0) return { kind, headers: [], rows: [], error: "file_unreadable" };

  // The name says spreadsheet, the bytes say otherwise.
  const sniffed = sniffKind(bytes);
  if (sniffed === "pdf" || sniffed === "image") {
    return { kind: sniffed, headers: [], rows: [], error: "kind_not_supported_yet" };
  }
  if (kind === "csv" && sniffed === "zip") return { kind: "unknown", headers: [], rows: [], error: "kind_unknown" };
  // A password-protected workbook is a compound file holding an "EncryptedPackage" stream. Saying so is worth a lot
  // more to a vet than "that file couldn't be read".
  if (kind === "xlsx" && isPasswordProtected(bytes)) {
    return { kind, headers: [], rows: [], error: "file_locked" };
  }
  if (kind === "xlsx") {
    const inflated = declaredInflatedBytes(bytes);
    if (inflated !== null && inflated > PARSE_LIMITS.maxInflatedBytes) {
      return { kind, headers: [], rows: [], error: "file_too_big_unpacked" };
    }
  }

  try {
    const { headers, rows } = kind === "csv" ? await parseCsv(bytes) : await parseSheet(bytes);
    if (rows.length === 0) return { kind, headers, rows: [], error: "file_empty" };
    if (headers.length === 0) return { kind, headers: [], rows: [], error: "no_headers" };
    // The "headers" are a patient's data: this file was exported without a header row, so every column name we would
    // use is really someone's record. Reading it would import nonsense under confident-looking field names.
    if (looksLikeDataRow(headers)) return { kind, headers, rows: [], error: "no_headers" };
    // Columns we cannot place at all: this is not a client list, and saying so beats showing the vet rows of
    // nothing. One recognisable column is enough to carry on — the vet places the rest themselves.
    if (Object.keys(guessMapping(headers).mapping ?? {}).length === 0) {
      return { kind, headers, rows: [], error: "no_columns_recognised" };
    }
    return {
      kind,
      headers: headers.slice(0, IMPORT_LIMITS.maxColumns),
      rows: rows.slice(0, PARSE_LIMITS.maxRows),
      truncated: rows.length > PARSE_LIMITS.maxRows,
    };
  } catch (e) {
    console.error("[clinicImportParse] parse failed:", e?.message);
    return { kind, headers: [], rows: [], error: "file_unreadable" };
  }
}
