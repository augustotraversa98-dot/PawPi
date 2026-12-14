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
import { IMPORT_LIMITS, SHEET_COLUMN, isKnownHeader } from "@/app/api/utils/clinicImportMapping";
import { normalize } from "@/app/api/utils/clinicImportMatch";

// Keys a hostile file must never set on a row object. The spreadsheet worker already drops these; the CSV parser
// builds plain objects by assignment, so the same list is applied here.
const BLOCKED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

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
  return String(value)
    .replace(/\u0000/g, "")
    // An unpaired surrogate survives JSON.stringify and then breaks the insert the same way.
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/g, "")
    .replace(/(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "$1")
    .slice(0, IMPORT_LIMITS.maxCellChars);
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

// What Windows-1252 has in 0x80-0x9F, spelt out: some Node versions decode "windows-1252" as Latin-1, so a "Ñ" that was
// broken once, a "€" or a curly quote came out as an invisible character there and right on another machine.
const WINDOWS =
  "\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f" +
  "\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178";
const fromWindows = (bytes) =>
  new TextDecoder("windows-1252").decode(bytes).replace(/[\u0080-\u009f]/g, (char) => WINDOWS[char.charCodeAt(0) - 0x80]);

/**
 * The file's text. UTF-8 when its bytes really are UTF-8; Windows-1252 otherwise.
 *
 * An export written by an older Excel on Windows is Latin-1, and decoding it as UTF-8 turns "Muñoz" into "Mu?oz" —
 * a name, silently corrupted, in a medical record. The bytes decide, not the characters that come out: one cell that
 * already held a "�" in the old system must not turn every accent of a good file into rubbish.
 */
function decodeText(bytes) {
  // Excel's "Unicode text" is UTF-16 with its mark in front.
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return fromWindows(bytes);
  }
}

// "RoldÃ¡n": UTF-8 that some program read as Windows-1252 and saved again. Turned back byte by byte, and only when the
// result is valid: "Ã" is also a letter.
const CP1252 = new Map(Array.from({ length: 256 }, (_, b) => [WINDOWS[b - 0x80] ?? String.fromCharCode(b), b]));
export function repairAccents(value) {
  if (typeof value !== "string" || !/[ÂÃâ][\u0080-\u00bf\u0152-\u0178\u02c6\u02dc\u2013-\u2122]/.test(value)) return value;
  const bytes = [];
  for (const char of value) {
    if (!CP1252.has(char)) return value;
    bytes.push(CP1252.get(char));
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bytes));
  } catch {
    return value;
  }
}

async function readCells(bytes, kind) {
  if (kind === "csv") {
    // A vet's CSV out of Excel is often semicolon-separated: papaparse works the delimiter out itself.
    const Papa = (await import("papaparse")).default;
    const text = decodeText(bytes).replace(/^\uFEFF/, "");
    const { delimiter } = Papa.parse(text.slice(0, 100000), { preview: 50, skipEmptyLines: "greedy" }).meta;
    const parsed = Papa.parse(text, {
      delimiter,
      skipEmptyLines: false,
      preview: PARSE_LIMITS.maxRows + HEADING_SEARCH + 1,
    });
    return [{ name: null, rows: Array.isArray(parsed?.data) ? parsed.data : [] }];
  }
  const result = await readSheetIsolated(Buffer.from(bytes), {
    maxRows: PARSE_LIMITS.maxRows + HEADING_SEARCH + 1,
    allSheets: true,
    maxValueChars: IMPORT_LIMITS.maxCellChars,
  });
  return Array.isArray(result?.sheets) ? result.sheets.filter((sheet) => Array.isArray(sheet?.rows)) : [];
}

// How far down a title, a date and a logo can push the headings.
const HEADING_SEARCH = 15;
const looksLikeData = (row) => filled(row).some((cell) => typeof cell !== "string" || /\d{3,}|@/.test(cell));
const filled = (row) => (Array.isArray(row) ? row : []).filter((cell) => String(cell ?? "").trim() !== "");

/**
 * One sheet of cells → { headers, rows, lines }: `lines` is each row's own line in the sheet, which is the number the
 * vet sees in Excel. Null when no row of it looks like headings: its first person would be taken for one.
 */
function tableOf(cells) {
  let at = -1;
  let best = 0;
  cells.slice(0, HEADING_SEARCH).forEach((row, i) => {
    const known = looksLikeData(row) ? 0 : filled(row).filter((cell) => isKnownHeader(repairAccents(cell))).length;
    if (known > best) [best, at] = [known, i];
  });
  if (at < 0) {
    // Headings we have never seen ("Col A, Col B"): the vet says what each is. A row of data is not headings.
    at = cells.findIndex((row) => filled(row).length > 0);
    if (at < 0 || filled(cells[at]).length < 2 || looksLikeData(cells[at])) return null;
  }
  const names = [];
  for (const cell of cells[at].slice(0, IMPORT_LIMITS.maxColumns)) {
    const name = String(repairAccents(cleanCell(cell)) ?? "").trim().slice(0, 200);
    // Two "Fecha" columns are two columns.
    let unique = name;
    for (let n = 2; unique && names.includes(unique); n += 1) unique = `${name} (${n})`;
    names.push(unique);
  }
  const rows = [];
  const lines = [];
  cells.slice(at + 1).forEach((row, i) => {
    if (filled(row).length === 0) return;
    const out = {};
    names.forEach((name, column) => {
      if (name && !BLOCKED_KEYS.has(name)) out[name] = repairAccents(cleanCell(row[column] ?? ""));
    });
    rows.push(out);
    lines.push(at + i + 2);
  });
  return { headers: names.filter((name) => name && !BLOCKED_KEYS.has(name)), rows, lines };
}

// Words that mean one thing on the "Vacunas" sheet and another on "Consultas": they carry their sheet's name.
const VAGUE = /^(fecha|observaciones|notas|obs|comentarios|nombre|tipo|detalle|estado|hora|nro|numero|id|codigo)$/;

/** Every sheet that holds a table, one under the other. A cover page or a chart is named in `skippedSheets`. */
function joinSheets(sheets) {
  const tables = [];
  const skippedSheets = [];
  for (const { name, rows } of sheets) {
    const table = tableOf(rows);
    if (table?.rows.length > 0) tables.push({ ...table, name });
    else if (!table && rows.some((row) => filled(row).length > 0)) skippedSheets.push(name ?? "");
  }
  if (tables.length <= 1) return { ...(tables[0] ?? { headers: [], rows: [], lines: [] }), skippedSheets, sheets: [] };
  const headers = [SHEET_COLUMN];
  const rows = [];
  const lines = [];
  for (const table of tables) {
    const renamed = new Map(
      table.headers.map((header) => [header, VAGUE.test(normalize(header)) ? `${header} (${table.name})`.slice(0, 200) : header]),
    );
    for (const header of renamed.values()) if (!headers.includes(header)) headers.push(header);
    // Lines go on counting from one sheet to the next: a row number is one row of the file.
    const base = lines.length === 0 ? 0 : lines[lines.length - 1];
    table.rows.forEach((row, i) => {
      rows.push({ [SHEET_COLUMN]: table.name, ...Object.fromEntries(Object.entries(row).map(([key, value]) => [renamed.get(key) ?? key, value])) });
      lines.push(base + table.lines[i]);
    });
  }
  return { headers, rows, lines, skippedSheets, sheets: tables.map((table) => table.name) };
}

// A photo, a PDF or a spreadsheet renamed to .csv "reads" as a page of rubbish rows, and a PDF renamed to .xlsx as one
// odd cell. The first bytes say what a file really is.
const starts = (bytes, ...signature) => signature.every((byte, i) => bytes[i] === byte);
const isZip = (bytes) => starts(bytes, 0x50, 0x4b);
const isOle = (bytes) => starts(bytes, 0xd0, 0xcf, 0x11, 0xe0);
const isPdf = (bytes) => starts(bytes, 0x25, 0x50, 0x44, 0x46);
const isImage = (bytes) =>
  starts(bytes, 0xff, 0xd8, 0xff) || starts(bytes, 0x89, 0x50, 0x4e, 0x47) || starts(bytes, 0x47, 0x49, 0x46, 0x38);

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
  if (isPdf(bytes) || isImage(bytes) || (kind === "csv" && (isZip(bytes) || isOle(bytes)))) {
    return { kind, headers: [], rows: [], error: "file_not_what_it_says" };
  }
  if (kind === "xlsx") {
    const inflated = declaredInflatedBytes(bytes);
    if (inflated !== null && inflated > PARSE_LIMITS.maxInflatedBytes) {
      return { kind, headers: [], rows: [], error: "file_too_big_unpacked" };
    }
  }

  try {
    const sheets = await readCells(bytes, kind);
    const limit = PARSE_LIMITS.maxRows;
    const cut = sheets.some((sheet) => sheet.rows.length > limit + HEADING_SEARCH);
    const { headers, rows, lines, skippedSheets, sheets: names } = joinSheets(sheets);
    if (rows.length === 0) {
      return { kind, headers: [], rows: [], error: skippedSheets.length > 0 ? "no_headers" : "file_empty" };
    }
    // Half a clinic is worse than none: a file over the limit is refused whole, never cut.
    if (cut || rows.length > limit) return { kind, headers: [], rows: [], error: "too_many_rows" };
    return { kind, headers: headers.slice(0, IMPORT_LIMITS.maxColumns), rows, lines, sheets: names, skippedSheets };
  } catch (e) {
    if (/\(password\)/.test(e?.message ?? "")) return { kind, headers: [], rows: [], error: "file_has_password" };
    console.error("[clinicImportParse] parse failed:", e?.message);
    return { kind, headers: [], rows: [], error: "file_unreadable" };
  }
}
