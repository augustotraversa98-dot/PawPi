// @vitest-environment node
// scripts/db/migrate-plan.mjs: which migrations the approval-gated workflow may apply, and how a verify script's output is read.
// Also pins the workflow's safety properties (environment gate, no secrets outside the approved job, manual + push triggers only).
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_PER_RUN, evaluateVerify, selectMigrations } from '../../../../../scripts/db/migrate-plan.mjs';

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
    const r = selectMigrations(['supabase/migrations/0178_b.sql', 'supabase/migrations/TEMPLATE.sql', 'docs/x.md', 'supabase/migrations/0177_a.sql'], fakeFs(files));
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
