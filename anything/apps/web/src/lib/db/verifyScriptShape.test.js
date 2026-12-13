import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

// Every hand-applied migration ships supabase/verify_NNNN.sql, and the apply pipeline runs it BEFORE touching the
// database: scripts/db/migrate-plan.mjs reads psql's CSV, treats a record whose LAST cell is "status" as the header,
// and counts PASS from the rows after it.
//
// So the last selected column has to be `status`. With it anywhere else the pipeline finds no header, reads zero rows
// and refuses to apply — which is exactly what happened to 0211: run 49165284417 stopped at "0 PASS, 0 not PASS", the
// migration never ran, and the only thing wrong was the order of two columns in a SELECT. The checks were all correct.
//
// A file can be wrong in a way no SQL test catches, because every row still reads PASS when you run it by hand. This
// one reads the files as text and pins the pipeline's contract instead.

const VERIFY_DIR = path.resolve(import.meta.dirname, "../../../../../../supabase");

/** The column list a file's FINAL select returns, or null when it does not end in a plain select. */
function finalSelectColumns(sql) {
  const withoutComments = sql.replace(/^\s*--.*$/gm, "");
  const statements = withoutComments
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
  const last = statements[statements.length - 1] ?? "";
  // The returning select is the LAST `select ... from` of that statement (a CTE's own selects come before it).
  const matches = [...last.matchAll(/select\s+([\s\S]*?)\s+from\s/gi)];
  if (matches.length === 0) return null;
  const columns = matches[matches.length - 1][1];
  if (columns.trim() === "*" || /\(/.test(columns)) return null;
  return columns
    .split(",")
    .map((c) => c.trim().split(/\s+/).pop()?.toLowerCase())
    .filter(Boolean);
}

const files = readdirSync(VERIFY_DIR)
  .filter((f) => /^verify_\d+\.sql$/.test(f))
  .sort();

describe("every verify script can be read by the apply pipeline", () => {
  it("finds the verify scripts at all, so a wrong path cannot make this test vacuous", () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it.each(files)("%s selects status as its last column", (file) => {
    const sql = readFileSync(path.join(VERIFY_DIR, file), "utf8");
    const columns = finalSelectColumns(sql);
    // Skipped where the shape cannot be read as a plain column list: a DO block, a transaction-shaped script, or a
    // select of unnamed expressions (verify_0129). Those predate the pipeline. Anything that NAMES a status column is
    // held to the contract, which is every script written since.
    if (columns === null || !columns.includes("status")) return;
    expect(columns[columns.length - 1], `${file} must select status LAST`).toBe("status");
  });
});
