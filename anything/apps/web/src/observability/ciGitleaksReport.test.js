// @vitest-environment node
// The secret-scan step must say WHERE a finding is (rule, file, line, commit) and never what it is. This runs the step's
// own script the way GitHub does (`bash -e`), with a stand-in `gitleaks` that writes a report and sets the exit code.
// No network.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Tests here SPAWN real processes (bash, git, node, jq), so their wall time is the runner's, not this process's:
// on a loaded CI runner the same work takes many times what it takes locally, and vitest's default 5 s per test
// left no headroom — a run that was perfectly correct timed out and made main red (2026-12-14). The ceiling below
// only bounds a genuine hang (locally the slowest of these tests takes about 1.5 s); it weakens no assertion.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
const WORKFLOW = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/gitleaks.yml'), 'utf8');

// The `run: |` block of the scan step, without its YAML indentation.
const SCRIPT = WORKFLOW.split('- name: Scan for secrets')[1]
  .split('run: |\n')[1]
  .split('\n')
  .map((line) => line.replace(/^ {10}/, ''))
  .join('\n');

const FINDING = {
  RuleID: 'some-rule',
  File: 'src/planted.js',
  StartLine: 12,
  Commit: 'abcdef0123456789',
  Match: 'DO-NOT-PRINT-MATCH',
  Secret: 'DO-NOT-PRINT-VALUE',
};

const FAKE_GITLEAKS = `#!/usr/bin/env bash
while [ $# -gt 0 ]; do
  if [ "$1" = "--report-path" ]; then printf '%s' "$FAKE_REPORT" > "$2"; fi
  shift
done
exit "$FAKE_EXIT"
`;

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gitleaks-step-'));
  fs.writeFileSync(path.join(dir, 'gitleaks'), FAKE_GITLEAKS, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, 'step.sh'), SCRIPT);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const run = (exit, env = {}) =>
  spawnSync('bash', ['-e', path.join(dir, 'step.sh')], {
    encoding: 'utf8',
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      RUNNER_TEMP: dir,
      FAKE_EXIT: String(exit),
      FAKE_REPORT: JSON.stringify(exit === 1 ? [FINDING] : []),
      ...env,
    },
  });

describe.each([
  ['a pull request', { BASE_SHA: 'a'.repeat(40), HEAD_SHA: 'b'.repeat(40) }],
  ['a whole-history run', {}],
])('the secret scan on %s', (_label, env) => {
  it('prints rule, file, line and commit of a finding, never its value, and fails', () => {
    const { status, stdout, stderr } = run(1, env);

    expect(status).toBe(1);
    expect(stdout).toContain('some-rule\tsrc/planted.js\t12\tabcdef01');
    expect(stdout + stderr).not.toContain('DO-NOT-PRINT');
  });

  it('passes when nothing is found', () => {
    const { status, stdout } = run(0, env);

    expect(status).toBe(0);
    expect(stdout).toContain('No secrets found.');
  });

  it('says so when gitleaks itself fails', () => {
    const { status, stdout } = run(126, env);

    expect(status).toBe(126);
    expect(stdout).toContain('gitleaks failed to run (exit 126)');
  });
});
