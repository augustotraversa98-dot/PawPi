// Reads the first sheet of an uploaded spreadsheet in a SEPARATE, short-lived worker thread.
//
// WHY. The spreadsheet parser (SheetJS `xlsx` 0.18.5, the last version on npm) has published flaws reachable from a
// crafted file: prototype pollution while reading (GHSA-4r6h-8v6p-xvw6) and a regular-expression DoS
// (GHSA-5pgg-2g8v-p4x9). Any signed-in person can create a business and upload a "price list", so the file is attacker
// controlled. Polluting Object.prototype inside the web server could change how every later request behaves (auth
// checks included), and a ReDoS would freeze the one event loop that serves everyone.
//
// A worker thread has its own JavaScript realm: whatever a hostile file does to Object.prototype stays in the worker,
// which is thrown away after one file. It also gets a hard time limit and its own memory ceiling, so a file that makes
// the parser spin or balloon only kills its worker. Only plain rows of strings, numbers and booleans come back.

import { Worker } from "node:worker_threads";
import { createRequire } from "node:module";

export const SHEET_WORKER_LIMITS = Object.freeze({
  timeoutMs: 15000,
  maxOldGenerationSizeMb: 256,
  maxKeyChars: 200,
  maxValueChars: 2000,
  maxSheets: 12,
  maxColumns: 200,
});

// Runs inside the worker (CommonJS, eval). Keeps own string/number/boolean values only and never copies a key that could
// reach a prototype.
const WORKER_SOURCE = `
const { parentPort, workerData } = require("node:worker_threads");
const BLOCKED = new Set(["__proto__", "constructor", "prototype"]);
try {
  const XLSX = require(workerData.xlsxPath);
  const wb = XLSX.read(Buffer.from(workerData.bytes), { type: "buffer", sheetRows: workerData.maxRows + 1 });
  const names = Array.isArray(wb.SheetNames) ? wb.SheetNames : [];
  // EVERY sheet, as rows of cells, for a caller that works the header row out itself: a clinic's export often puts
  // the clinic's name above the headers, and splits clients, visits and vaccines across three sheets.
  if (workerData.matrix) {
    const sheets = [];
    for (const name of names.slice(0, workerData.maxSheets)) {
      const grid = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, blankrows: false, defval: null });
      const rows = [];
      for (const row of Array.isArray(grid) ? grid.slice(0, workerData.maxRows + 1) : []) {
        const cells = [];
        for (const value of Array.isArray(row) ? row.slice(0, workerData.maxColumns) : []) {
          if (typeof value === "string") cells.push(value.slice(0, workerData.maxValueChars));
          else if ((typeof value === "number" && Number.isFinite(value)) || typeof value === "boolean") cells.push(value);
          else cells.push(null);
        }
        rows.push(cells);
      }
      sheets.push({ name: String(name).slice(0, workerData.maxKeyChars), rows });
    }
    parentPort.postMessage({ sheets });
  } else {
    const first = names[0];
    const rows = first ? XLSX.utils.sheet_to_json(wb.Sheets[first]) : [];
    const out = [];
    for (const row of Array.isArray(rows) ? rows.slice(0, workerData.maxRows) : []) {
      const clean = {};
      for (const key of Object.keys(row)) {
        if (BLOCKED.has(key)) continue;
        const value = row[key];
        if (typeof value === "string") clean[key.slice(0, workerData.maxKeyChars)] = value.slice(0, workerData.maxValueChars);
        else if ((typeof value === "number" && Number.isFinite(value)) || typeof value === "boolean") {
          clean[key.slice(0, workerData.maxKeyChars)] = value;
        }
      }
      out.push(clean);
    }
    parentPort.postMessage({ rows: out });
  }
} catch (error) {
  parentPort.postMessage({ error: (error && error.name) || "Error" });
}
`;

function resolveXlsx() {
  return createRequire(import.meta.url).resolve("xlsx");
}

/**
 * @param {Buffer|Uint8Array|ArrayBuffer} buffer the file's bytes
 * @param {{ maxRows: number, timeoutMs?: number, xlsxPath?: string }} options
 * @returns {Promise<{ rows: Array<Record<string, string|number|boolean>> }>} by default; with `matrix: true`,
 *   {@link Promise<{ sheets: Array<{ name: string, rows: Array<Array<string|number|boolean|null>> }> }>} — every
 *   sheet as rows of cells, for a caller that finds the header row itself. Rejects on a parse error, timeout or crash.
 */
export function readSheetIsolated(buffer, { maxRows, timeoutMs = SHEET_WORKER_LIMITS.timeoutMs, xlsxPath, matrix = false } = {}) {
  return new Promise((resolve, reject) => {
    const bytes = new Uint8Array(buffer instanceof ArrayBuffer ? buffer : buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
    let worker;
    try {
      worker = new Worker(WORKER_SOURCE, {
        eval: true,
        workerData: {
          bytes,
          maxRows,
          xlsxPath: xlsxPath ?? resolveXlsx(),
          maxKeyChars: SHEET_WORKER_LIMITS.maxKeyChars,
          maxValueChars: SHEET_WORKER_LIMITS.maxValueChars,
          maxSheets: SHEET_WORKER_LIMITS.maxSheets,
          maxColumns: SHEET_WORKER_LIMITS.maxColumns,
          matrix,
        },
        transferList: [bytes.buffer],
        resourceLimits: { maxOldGenerationSizeMb: SHEET_WORKER_LIMITS.maxOldGenerationSizeMb },
        env: {}, // the worker never needs the server's secrets
        stdout: true,
        stderr: true,
      });
    } catch (error) {
      reject(error);
      return;
    }
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.terminate().catch(() => {});
      fn(value);
    };
    const timer = setTimeout(() => finish(reject, new Error("spreadsheet parse timed out")), timeoutMs);
    worker.once("message", (msg) => {
      if (msg && Array.isArray(msg.sheets)) finish(resolve, { sheets: msg.sheets });
      else if (msg && Array.isArray(msg.rows)) finish(resolve, { rows: msg.rows });
      else finish(reject, new Error(`spreadsheet parse failed (${msg?.error ?? "unknown"})`));
    });
    worker.once("error", (error) => finish(reject, error));
    worker.once("exit", (code) => finish(reject, new Error(`spreadsheet worker exited (${code})`)));
  });
}
