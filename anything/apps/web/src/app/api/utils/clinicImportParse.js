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
import { IMPORT_LIMITS } from "@/app/api/utils/clinicImportMapping";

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
 * The file's text. UTF-8 first; where that leaves replacement characters, Windows-1252 instead.
 *
 * An export written by an older Excel on Windows is Latin-1, and decoding it as UTF-8 turns "Muñoz" into "Mu?oz" —
 * a name, silently corrupted, in a medical record. A real UTF-8 file never decodes to U+FFFD, so its presence is
 * the signal; windows-1252 maps every byte, so the second attempt cannot fail.
 */
function decodeText(bytes) {
  const utf8 = new TextDecoder("utf-8").decode(bytes);
  if (!utf8.includes("\uFFFD")) return utf8;
  try {
    return new TextDecoder("windows-1252").decode(bytes);
  } catch {
    return utf8;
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

async function parseSheet(bytes) {
  // readSheetIsolated resolves { rows }, not the array itself.
  // One row past the cap, so "there were more" is a fact rather than a guess (the cap used to be applied first, which
  // made `truncated` permanently false and cut 6,000 rows to 5,000 in silence).
  const result = await readSheetIsolated(Buffer.from(bytes), { maxRows: PARSE_LIMITS.maxRows + 1 });
  const list = (Array.isArray(result?.rows) ? result.rows : []).map(cleanRow);
  // The worker returns objects keyed by the header cell, so the headers are the union of the keys, in first-seen
  // order (a vet's sheet often leaves a cell empty in the first row).
  const headers = [];
  for (const row of list) {
    for (const key of Object.keys(row ?? {})) if (!headers.includes(key)) headers.push(key);
  }
  return { headers, rows: list };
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
