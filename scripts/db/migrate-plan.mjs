#!/usr/bin/env node
// Helpers for .github/workflows/db-migrate.yml (approval-gated production migrations). Node >= 18, ZERO dependencies.
//
//   node scripts/db/migrate-plan.mjs select <file>...       print the migrations to apply (one per line, ordered) or exit 1
//   node scripts/db/migrate-plan.mjs verify < psql.csv       exit 0 = every row PASS | 1 = some row is not PASS | 2 = no rows
//                                                            (3 = the checker itself crashed). Only 1 may lead to an apply.
//
// Rules (covered by anything/apps/web/src/observability/db-migrate.test.js):
//   * only supabase/migrations/NNNN_name.sql files count (TEMPLATE.sql, fixtures and anything else are ignored);
//   * EVERY selected migration must ship supabase/verify_NNNN.sql: the verify is how the workflow knows a migration is
//     already applied (all PASS before = skip) and that the apply worked (all PASS after = done);
//   * at most MAX_PER_RUN migrations per run, applied in number order.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MIGRATION_RE = /^supabase\/migrations\/(\d{4})_[a-z0-9_]+\.sql$/;
export const MAX_PER_RUN = 3;

/** @returns {{ok: true, migrations: {number, file, verify, concurrently}[]} | {ok: false, problems: string[]}} */
export function selectMigrations(files, { exists = (p) => fs.existsSync(p), read = (p) => fs.readFileSync(p, 'utf8') } = {}) {
  const problems = [];
  const picked = [];
  for (const f of [...new Set(files)]) {
    const m = MIGRATION_RE.exec(f);
    if (!m) continue;
    const verify = `supabase/verify_${m[1]}.sql`;
    if (!exists(f)) problems.push(`${f}: file not found`);
    else if (!exists(verify)) problems.push(`${f}: missing ${verify} (every auto-applied migration needs a verify script)`);
    else picked.push({ number: m[1], file: f, verify, concurrently: /\bconcurrently\b/i.test(read(f)) });
  }
  picked.sort((a, b) => a.number.localeCompare(b.number));
  const numbers = picked.map((p) => p.number);
  if (new Set(numbers).size !== numbers.length) problems.push(`two files share a migration number: ${numbers.join(', ')}`);
  if (picked.length > MAX_PER_RUN) problems.push(`${picked.length} migrations in one run (max ${MAX_PER_RUN}); apply them in smaller batches`);
  if (!picked.length && !problems.length) problems.push('no supabase/migrations/NNNN_*.sql file selected');
  return problems.length ? { ok: false, problems } : { ok: true, migrations: picked };
}

/**
 * RFC 4180 CSV (what psql --csv prints) -> array of records (arrays of cells). A quoted field may hold commas, line
 * breaks and doubled quotes (""); psql quotes any value that has one, e.g. a policy expression in a verify `detail`.
 * Blank lines are dropped.
 */
export function parseCsv(text) {
  const records = [];
  let record = [];
  let cell = '';
  let quoted = false;
  const s = String(text);
  const endRecord = () => {
    record.push(cell);
    if (record.length > 1 || record[0].trim() !== '') records.push(record);
    record = [];
    cell = '';
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      record.push(cell);
      cell = '';
    } else if (ch === '\n') endRecord();
    else if (ch === '\r' && s[i + 1] === '\n') {
      endRecord();
      i++;
    } else cell += ch;
  }
  if (cell !== '' || record.length) endRecord();
  return records;
}

/**
 * psql --csv output of a verify script -> 0 all PASS | 1 some row not PASS | 2 no rows.
 * Every verify script ends `select ..., status from checks`: status is the LAST column, and a record whose last cell is
 * `status` is a header (psql prints one per result set). Records are parsed as real CSV, so a quoted `detail` holding
 * commas or line breaks stays one row (a multi-line `detail` once made run 48084117579 re-apply an already-live 0179).
 */
export function evaluateVerify(csv) {
  let pass = 0;
  let fail = 0;
  let inChecks = false;
  for (const record of parseCsv(csv)) {
    const last = record[record.length - 1].trim();
    if (last.toLowerCase() === 'status') {
      inChecks = true;
      continue;
    }
    if (!inChecks) continue;
    if (last === 'PASS') pass++;
    else fail++;
  }
  if (!pass && !fail) return { code: 2, pass, fail };
  return { code: fail ? 1 : 0, pass, fail };
}

async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

export async function main(argv = process.argv.slice(2)) {
  const [cmd, ...rest] = argv;
  if (cmd === 'select') {
    const r = selectMigrations(rest);
    if (!r.ok) {
      for (const p of r.problems) console.error(`::error::${p}`);
      return 1;
    }
    for (const m of r.migrations) console.log(`${m.number} ${m.file} ${m.verify} ${m.concurrently ? 'no-tx' : 'tx'}`);
    return 0;
  }
  if (cmd === 'verify') {
    const r = evaluateVerify(await readStdin());
    console.log(`verify: ${r.pass} PASS, ${r.fail} not PASS`);
    return r.code;
  }
  console.error('usage: migrate-plan.mjs select <file>... | verify < psql.csv');
  return 1;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      console.error(err);
      process.exit(3); // never 1: the workflow reads 1 as "not applied yet"
    },
  );
}
