// @vitest-environment node
//
// Migration numbering guard. Several sessions write migrations at the same time; two files with the same number (or a
// renumbered migration whose verify file was left behind) would be applied in an unclear order, or not at all, by
// whoever pastes them into the Supabase SQL editor. CI checks the merge result of every PR, so a PR that takes a number
// main already has fails here.
//
// Rules for supabase/migrations/:
//   1. every file is TEMPLATE.sql or NNNN_lower_snake_name.sql;
//   2. no number is used twice;
//   3. numbers run without gaps, except the ones in KNOWN_GAPS (each with its reason);
// and for supabase/verify_NNNN*.sql: 4. each one names a number that has a migration (or a KNOWN_GAPS entry).

import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// scripts -> web -> apps -> anything -> repo root
const SUPABASE_DIR = path.resolve(__dirname, '../../../../supabase');
const MIGRATIONS_DIR = path.join(SUPABASE_DIR, 'migrations');

// Numbers deliberately without a migration file. Do not add one without a reason.
const KNOWN_GAPS = {
  136: 'pawpi_app password rotation: a manual \\password step, checked by supabase/verify_0136_pawpi_app_password.sql (docs/ops/secret-rotation-runbook.md)',
};

const NAME = /^(\d{4})_[a-z0-9_]+\.sql$/;

const migrationFiles = readdirSync(MIGRATIONS_DIR).filter((f) => f !== 'TEMPLATE.sql');
const numbered = migrationFiles
  .map((f) => ({ file: f, match: NAME.exec(f) }))
  .filter((x) => x.match)
  .map((x) => ({ file: x.file, n: Number(x.match[1]) }));

describe('supabase/migrations numbering', () => {
  it('every file is TEMPLATE.sql or NNNN_lower_snake_name.sql', () => {
    expect(migrationFiles.filter((f) => !NAME.test(f))).toEqual([]);
  });

  it('no number is used twice', () => {
    const byNumber = new Map();
    for (const { file, n } of numbered) byNumber.set(n, [...(byNumber.get(n) ?? []), file]);
    const duplicates = [...byNumber.values()].filter((files) => files.length > 1);
    expect(duplicates).toEqual([]);
  });

  it('numbers run without gaps (apart from the documented ones)', () => {
    const present = new Set(numbered.map((x) => x.n));
    const max = Math.max(...present);
    const missing = [];
    for (let n = Math.min(...present); n <= max; n += 1) {
      if (!present.has(n) && !(n in KNOWN_GAPS)) missing.push(String(n).padStart(4, '0'));
    }
    expect(missing).toEqual([]);
  });

  it('a documented gap is still a gap (remove it from KNOWN_GAPS once a migration takes the number)', () => {
    const present = new Set(numbered.map((x) => x.n));
    expect(Object.keys(KNOWN_GAPS).map(Number).filter((n) => present.has(n))).toEqual([]);
  });

  it('every supabase/verify_NNNN*.sql matches a migration number', () => {
    const present = new Set(numbered.map((x) => x.n));
    const orphans = readdirSync(SUPABASE_DIR)
      .filter((f) => /^verify_\d{4}.*\.sql$/.test(f))
      .filter((f) => {
        const n = Number(f.slice('verify_'.length, 'verify_'.length + 4));
        return !present.has(n) && !(n in KNOWN_GAPS);
      });
    expect(orphans).toEqual([]);
  });
});
