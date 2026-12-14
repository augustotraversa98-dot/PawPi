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
});

// Runs inside the worker (CommonJS, eval). Keeps own string/number/boolean values only and never copies a key that could
// reach a prototype.
const WORKER_SOURCE = `
const { parentPort, workerData } = require("node:worker_threads");
const BLOCKED = new Set(["__proto__", "constructor", "prototype"]);
try {
  const XLSX = require(workerData.xlsxPath);
  const wb = XLSX.read(Buffer.from(workerData.bytes), { type: "buffer", sheetRows: workerData.maxRows + 1 });
  if (workerData.allSheets) {
    // Every sheet as plain rows of cells: the importer finds the heading row itself.
    const sheets = (wb.SheetNames || []).slice(0, 20).map((name) => ({
      name: String(name).slice(0, 100),
      rows: XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, blankrows: true, defval: null }).map((row) =>
        Array.from(row).slice(0, 200).map((value) =>
          typeof value === "string" ? value.slice(0, workerData.maxValueChars)
            : (typeof value === "number" && Number.isFinite(value)) || typeof value === "boolean" ? value : null)),
    }));
    parentPort.postMessage({ rows: [], sheets });
  } else {
  const first = wb.SheetNames && wb.SheetNames[0];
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
  parentPort.postMessage({ error: /password|encrypt/i.test((error && error.message) || "") ? "password" : (error && error.name) || "Error" });
}
`;

function resolveXlsx() {
  return createRequire(import.meta.url).resolve("xlsx");
}

/**
 * @param {Buffer|Uint8Array|ArrayBuffer} buffer the file's bytes
 * @param {{ maxRows: number, timeoutMs?: number, xlsxPath?: string, allSheets?: boolean, maxValueChars?: number }} options
 *   allSheets: also answers `sheets`, every sheet as { name, rows: cells[][] }, and no `rows`.
 * @returns {Promise<{ rows: Array<Record<string, string|number|boolean>> }>} rejects on a parse error, timeout or crash
 */
export function readSheetIsolated(buffer, { maxRows, timeoutMs = SHEET_WORKER_LIMITS.timeoutMs, xlsxPath, allSheets = false, maxValueChars = SHEET_WORKER_LIMITS.maxValueChars } = {}) {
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
          maxValueChars,
          allSheets,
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
      if (msg && Array.isArray(msg.rows)) finish(resolve, allSheets ? { rows: msg.rows, sheets: msg.sheets } : { rows: msg.rows });
      else finish(reject, new Error(`spreadsheet parse failed (${msg?.error ?? "unknown"})`));
    });
    worker.once("error", (error) => finish(reject, error));
    worker.once("exit", (code) => finish(reject, new Error(`spreadsheet worker exited (${code})`)));
  });
}
