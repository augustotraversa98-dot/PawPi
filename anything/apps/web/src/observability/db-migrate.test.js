// @vitest-environment node
// scripts/db/migrate-plan.mjs: which migrations the approval-gated workflow may apply, and how a verify script's output is read.
// Also pins the workflow's safety properties (environment gate, no secrets outside the approved job, manual + push triggers only).
import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MAX_PER_RUN, evaluateVerify, parseCsv, selectMigrations } from '../../../../../scripts/db/migrate-plan.mjs';

// Tests here SPAWN real processes (bash, git, node, jq), so their wall time is the runner's, not this process's:
// on a loaded CI runner the same work takes many times what it takes locally, and vitest's default 5 s per test
// left no headroom — a run that was perfectly correct timed out and made main red (2026-12-14). The ceiling below
// only bounds a genuine hang (locally the slowest of these tests takes about 1.5 s); it weakens no assertion.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../../../..');

const fakeFs = (files) => ({ exists: (p) => p in files, read: (p) => files[p] ?? '' });

describe('selectMigrations', () => {
  it('picks numbered migrations in order, flags CONCURRENTLY ones, ignores everything else', () => {
    const files = {
      'supabase/migrations/0178_b.sql': 'create index concurrently x on y (z);',
      'supabase/migrations/0177_a.sql': 'alter table t add column c int;',
      'supabase/verify_0177.sql': '',
      'supabase/verify_0178.sql': '',
      'supabase/migrations/TEMPLATE.sql': '',
    };
    const r = selectMigrations(['supabase/migrations/0178_b.sql', 'supabase/migrations/TEMPLATE.sql', 'notes.txt', 'supabase/migrations/0177_a.sql'], fakeFs(files));
    expect(r.ok).toBe(true);
    expect(r.migrations.map((m) => [m.number, m.concurrently])).toEqual([['0177', false], ['0178', true]]);
  });

  it('refuses a migration without a verify script', () => {
    const r = selectMigrations(['supabase/migrations/0177_a.sql'], fakeFs({ 'supabase/migrations/0177_a.sql': '' }));
    expect(r.ok).toBe(false);
    expect(r.problems[0]).toMatch(/missing supabase\/verify_0177\.sql/);
  });

  it('refuses duplicates numbers, too many at once, and an empty selection', () => {
    const files = { 'supabase/migrations/0177_a.sql': '', 'supabase/migrations/0177_b.sql': '', 'supabase/verify_0177.sql': '' };
    expect(selectMigrations(Object.keys(files), fakeFs(files)).ok).toBe(false);
    const many = {};
    for (let i = 0; i <= MAX_PER_RUN; i++) {
      many[`supabase/migrations/02${String(i).padStart(2, '0')}_x.sql`] = '';
      many[`supabase/verify_02${String(i).padStart(2, '0')}.sql`] = '';
    }
    expect(selectMigrations(Object.keys(many), fakeFs(many)).problems.join()).toMatch(/max/);
    expect(selectMigrations(['README.md'], fakeFs({})).ok).toBe(false);
  });

  it('rejects odd names (no path tricks)', () => {
    const files = { 'supabase/migrations/0177_a.sql': '', 'supabase/verify_0177.sql': '' };
    expect(selectMigrations(['supabase/migrations/../migrations/0177_a.sql', 'x/supabase/migrations/0177_a.sql'], fakeFs(files)).ok).toBe(false);
  });
});

describe('evaluateVerify', () => {
  it('all PASS -> 0, any other status -> 1, no rows -> 2', () => {
    expect(evaluateVerify('ord,check_name,detail,status\n1,a,"x, y",PASS\n2,b,1,PASS\n').code).toBe(0);
    expect(evaluateVerify('ord,check_name,detail,status\n1,a,1,PASS\n2,b,0,FAIL\n')).toMatchObject({ code: 1, pass: 1, fail: 1 });
    expect(evaluateVerify('ord,check_name,detail,status\n1,a,1,PARTIAL\n').code).toBe(1);
    expect(evaluateVerify('ord,check_name,detail,status\n').code).toBe(2);
    expect(evaluateVerify('').code).toBe(2);
  });

  it('reads several result sets', () => {
    expect(evaluateVerify('check_name,detail,status\na,1,PASS\ncheck_name,detail,status\nb,1,FAIL\n').code).toBe(1);
  });

  // Run 48084117579 (2026-12-08): verify_0179 rows 5 and 6 print a policy expression with line breaks in `detail`. Split on
  // newlines, each continuation line counted as a "not PASS" row, so an already-live 0179 was applied again.
  it('a quoted multi-line detail stays one row (the 0179 re-apply)', () => {
    const csv = 'ord,check_name,detail,status\n1,a,none,PASS\n5,b,"((EXISTS ( SELECT 1\n   FROM providers p\n  WHERE x",PASS\n';
    expect(evaluateVerify(csv)).toEqual({ code: 0, pass: 2, fail: 0 });
    expect(evaluateVerify(csv.replace(/\n/g, '\r\n'))).toEqual({ code: 0, pass: 2, fail: 0 });
    expect(evaluateVerify(csv.replace('x",PASS', 'x",FAIL'))).toEqual({ code: 1, pass: 1, fail: 1 });
  });

  it('quoted commas and doubled quotes do not move the status column', () => {
    expect(evaluateVerify('ord,check_name,detail,status\n1,a,"x, PASS, y",FAIL\n')).toEqual({ code: 1, pass: 0, fail: 1 });
    expect(evaluateVerify('ord,check_name,detail,status\n1,a,"say ""hi"", then\nbye",PASS\n2,b,"""",PASS\n')).toEqual({ code: 0, pass: 2, fail: 0 });
    expect(parseCsv('a,"say ""hi"", then\nbye",PASS\n')).toEqual([['a', 'say "hi", then\nbye', 'PASS']]);
    expect(parseCsv('"status"\n')).toEqual([['status']]);
  });

  it('every committed verify script ends with a status column (the format the workflow reads)', () => {
    const dir = path.join(REPO_ROOT, 'supabase');
    const recent = fs.readdirSync(dir).filter((f) => /^verify_01[7-9]\d\.sql$/.test(f));
    expect(recent.length).toBeGreaterThan(0);
    for (const f of recent) expect(fs.readFileSync(path.join(dir, f), 'utf8')).toMatch(/\bstatus\b/i);
  });
});

describe('db-migrate workflow safety', () => {
  const wf = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/db-migrate.yml'), 'utf8');

  it('the database secret appears only in the job gated by the protected environment', () => {
    const applyJob = wf.slice(wf.indexOf('\n  apply:'));
    expect(applyJob).toMatch(/environment:\s*production-db/);
    expect(wf.slice(0, wf.indexOf('\n  apply:'))).not.toMatch(/secrets\./);
    expect(applyJob).toMatch(/secrets\.SUPABASE_MIGRATION_DB_URL/);
  });

  it('checks the environment really requires a reviewer before anything else', () => {
    expect(wf).toMatch(/required_reviewers/);
  });

  it('runs only on push to main (migration files) or a manual dispatch', () => {
    expect(wf).not.toMatch(/pull_request/);
    expect(wf).not.toMatch(/schedule:/);
    expect(wf).toMatch(/branches:\s*\[main\]/);
  });
});

// Runs the workflow's real "Apply and verify" script with a fake psql on PATH: what happens when verify cannot run.
describe('db-migrate workflow apply step', () => {
  const wf = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/db-migrate.yml'), 'utf8');
  const step = wf.slice(wf.indexOf('- name: Apply and verify'));
  const script = step
    .slice(step.indexOf('run: |') + 'run: |'.length)
    .split('\n')
    .map((l) => l.replace(/^ {10}/, ''))
    .join('\n');

  // verifies: what each successive verify call prints ({ csv } or { err } = psql fails); the fake apply only records it ran.
  function runApply(verifies) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'db-migrate-'));
    const bin = path.join(dir, 'bin');
    fs.mkdirSync(bin);
    verifies.forEach((v, i) => {
      if (v.err != null) fs.writeFileSync(path.join(dir, `verify${i + 1}.err`), v.err);
      else fs.writeFileSync(path.join(dir, `verify${i + 1}.csv`), v.csv);
    });
    const psql = [
      '#!/usr/bin/env bash',
      'for a in "$@"; do f="$a"; done',
      'case "$f" in',
      '  *verify_*)',
      '    n=$(( $(cat "$FAKE/count" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$FAKE/count"',
      '    if [ -f "$FAKE/verify$n.err" ]; then cat "$FAKE/verify$n.err" >&2; exit 2; fi',
      '    cat "$FAKE/verify$n.csv" ;;',
      '  *) echo "$f" >> "$FAKE/applied" ;;',
      'esac',
      '',
    ].join('\n');
    fs.writeFileSync(path.join(bin, 'psql'), psql, { mode: 0o755 });
    fs.writeFileSync(path.join(bin, 'sudo'), '#!/usr/bin/env bash\nexit 0\n', { mode: 0o755 });
    // `-e` like the runner (`shell: /usr/bin/bash -e {0}`): without it a step that dies on a non-zero exit looked fine here
    // (run 48193495845 stopped on verify's "not applied yet" before applying 0180).
    const r = spawnSync('bash', ['-e', '-c', script], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        FAKE: dir,
        DB_URL: 'postgresql://fake',
        LIST: '0179 supabase/migrations/0179_x.sql supabase/verify_0179.sql tx',
        GITHUB_STEP_SUMMARY: path.join(dir, 'summary'),
      },
    });
    const appliedFile = path.join(dir, 'applied');
    const applied = fs.existsSync(appliedFile) ? fs.readFileSync(appliedFile, 'utf8').trim().split('\n') : [];
    fs.rmSync(dir, { recursive: true, force: true });
    return { status: r.status, out: r.stdout + r.stderr, applied };
  }

  const PASS = 'ord,check_name,detail,status\n1,a,"multi\nline",PASS\n';
  const NOT_YET = 'ord,check_name,detail,status\n1,a,none,FAIL\n';

  it('a psql error during verify stops the job and applies nothing', () => {
    const r = runApply([{ err: 'psql: error: connection to server failed: password authentication failed' }]);
    expect(r.applied).toEqual([]);
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/::error::0179: could not run its verify/);
    expect(r.out).toMatch(/password authentication failed/);
  });

  it('a verify that returns no rows stops the job and applies nothing', () => {
    const r = runApply([{ csv: '' }]);
    expect(r.applied).toEqual([]);
    expect(r.status).not.toBe(0);
    expect(r.out).toMatch(/::error::0179: could not run its verify/);
  });

  it('all PASS before (multi-line detail included) skips the apply', () => {
    const r = runApply([{ csv: PASS }]);
    expect(r.applied).toEqual([]);
    expect(r.status).toBe(0);
    expect(r.out).toMatch(/already live\. Skipped/);
  });

  it('only "verify ran and some row is not PASS" leads to apply; verify after must then be all PASS', () => {
    expect(runApply([{ csv: NOT_YET }, { csv: PASS }])).toMatchObject({ status: 0, applied: ['supabase/migrations/0179_x.sql'] });
    const bad = runApply([{ csv: NOT_YET }, { csv: NOT_YET }]);
    expect(bad.applied).toEqual(['supabase/migrations/0179_x.sql']);
    expect(bad.status).not.toBe(0);
    expect(bad.out).toMatch(/APPLIED but its verify is not all PASS/);
  });
});
