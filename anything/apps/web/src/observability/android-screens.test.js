// @vitest-environment node
// anything/apps/mobile/.maestro/android-screens/run.sh (nightly Android screenshots, .github/workflows/android-screens.yml).
// Maestro 2 saves takeScreenshot files into its test output dir, not the working directory, so without
// --test-output-dir every run uploaded an artifact with notes.txt and no screenshots (and no evidence for a failed flow).
// This runs the script against fake adb / maestro / sleep and checks the files land under the uploaded folder.
import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Tests here SPAWN real processes (bash, git, node, jq), so their wall time is the runner's, not this process's:
// on a loaded CI runner the same work takes many times what it takes locally, and vitest's default 5 s per test
// left no headroom — a run that was perfectly correct timed out and made main red (2026-12-14). The ceiling below
// only bounds a genuine hang (locally the slowest of these tests takes about 1.5 s); it weakens no assertion.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../../../..');
const RUN_SH = path.join(REPO_ROOT, 'anything/apps/mobile/.maestro/android-screens/run.sh');

function shim(dir, name, body) {
  const p = path.join(dir, name);
  fs.writeFileSync(p, `#!/usr/bin/env bash\n${body}\n`);
  fs.chmodSync(p, 0o755);
}

function runWithFakes({ failFlow } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'android-screens-'));
  const bin = path.join(tmp, 'bin');
  const out = path.join(tmp, 'out');
  fs.mkdirSync(bin);
  const state = path.join(tmp, 'locale');
  const calls = path.join(tmp, 'maestro-calls');
  fs.writeFileSync(state, 'en-US');
  shim(bin, 'sleep', 'exit 0');
  shim(
    bin,
    'adb',
    `case "$*" in
  *"getprop persist.sys.locale"*) cat "${state}";;
  *"setprop persist.sys.locale"*) echo "$*" | sed -E 's/.*persist\\.sys\\.locale ([^;]+);.*/\\1/' > "${state}";;
  *getprop*) echo test;;
esac
exit 0`,
  );
  shim(
    bin,
    'maestro',
    `echo "$*" >> "${calls}"
dir=""; prev=""
for a in "$@"; do [ "$prev" = "--test-output-dir" ] && dir="$a"; prev="$a"; done
[ -n "$dir" ] || exit 3
mkdir -p "$dir/screenshots" && : > "$dir/screenshots/01-welcome.png"
case "$*" in *${failFlow ?? '__none__'}*) mkdir -p "$dir/screen-hierarchy"; exit 1;; esac
exit 0`,
  );
  const r = spawnSync('bash', [RUN_SH, '/dev/null', out], {
    env: { PATH: `${bin}:${process.env.PATH}`, HOME: tmp },
    encoding: 'utf8',
  });
  return { r, out, calls: fs.readFileSync(calls, 'utf8').trim().split('\n') };
}

const pngs = (dir) =>
  fs.readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.png')).map(String).sort();

describe('android-screens run.sh', () => {
  it('saves each flow\'s screenshots inside the uploaded folder, per language', () => {
    const { r, out, calls } = runWithFakes();
    expect(r.status).toBe(0);
    expect(calls).toHaveLength(2);
    for (const c of calls) expect(c).toContain(`--test-output-dir ${out}/`);
    expect(pngs(out)).toEqual([
      path.join('en', 'signed-out', 'screenshots', '01-welcome.png'),
      path.join('es', 'signed-out', 'screenshots', '01-welcome.png'),
    ]);
  });

  it('keeps going after a failed flow, fails at the end and keeps the failure evidence', () => {
    const { r, out } = runWithFakes({ failFlow: 'Iniciar' });
    expect(r.status).toBe(1);
    expect(fs.existsSync(path.join(out, 'es', 'signed-out', 'screen-hierarchy'))).toBe(true);
    expect(fs.readFileSync(path.join(out, 'notes.txt'), 'utf8')).toMatch(/es: signed-out\.yaml FAILED \(see es\/signed-out\//);
  });
});
