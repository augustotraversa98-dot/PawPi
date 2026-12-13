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

export const PARSE_LIMITS = Object.freeze({
  maxBytes: 25 * 1024 * 1024, // the business-file upload cap
  fetchTimeoutMs: 30000,
  maxRows: IMPORT_LIMITS.maxRows,
});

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

async function parseCsv(bytes) {
  const Papa = (await import("papaparse")).default;
  // A vet's CSV out of Excel is often latin1 and semicolon-separated; papaparse works the delimiter out itself, and
  // the replacement characters a wrong encoding leaves are visible to the vet in the preview rather than silently
  // changing a name.
  const text = new TextDecoder("utf-8").decode(bytes);
  const parsed = Papa.parse(text.replace(/^﻿/, ""), {
    header: true,
    skipEmptyLines: "greedy",
    preview: PARSE_LIMITS.maxRows,
  });
  const rows = Array.isArray(parsed?.data) ? parsed.data : [];
  const headers = Array.isArray(parsed?.meta?.fields) ? parsed.meta.fields.filter(Boolean) : Object.keys(rows[0] ?? {});
  return { headers, rows };
}

async function parseSheet(bytes) {
  const rows = await readSheetIsolated(Buffer.from(bytes), { maxRows: PARSE_LIMITS.maxRows });
  const list = Array.isArray(rows) ? rows : [];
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
