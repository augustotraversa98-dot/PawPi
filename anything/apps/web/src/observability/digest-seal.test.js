// @vitest-environment node
// The sealed digest path for token-less agent sessions: scripts/observability/digest-seal.mjs, fetch-digest.mjs and
// .github/workflows/health-digest.yml. Proves: only the holder of the one-time private key can read the digest, weak or
// non-RSA keys are refused (never a clear-text fallback), the sealed line is found in a timestamped Actions log, tampering
// is detected, and the workflow never prints, uploads or summarises the digest in clear.
import { describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MARKER, newKeyPair, openSealed, parsePublicKey, seal } from '../../../../../scripts/observability/digest-seal.mjs';
import { fetchDigest, findRun } from '../../../../../scripts/observability/fetch-digest.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../../../../..');
const DIGEST = '# PawPi production health digest (last 6 h)\n\n- **Requests**: 1234\n';
const keys = newKeyPair();
const asLog = (line) => `2026-12-08T19:05:07.1Z ##[group]Run node scripts/observability/digest-seal.mjs seal\n2026-12-08T19:05:08.2Z ${line}\n2026-12-08T19:05:08.3Z Post job cleanup.\n`;

describe('seal / open', () => {
  it('round-trips, and the sealed line never contains the digest text', () => {
    const line = seal(DIGEST, keys.pubkeyB64);
    expect(line.startsWith(MARKER)).toBe(true);
    expect(line).not.toContain('Requests');
    expect(Buffer.from(line.slice(MARKER.length), 'base64').toString()).not.toContain('1234');
    expect(openSealed(asLog(line), keys.privateKeyPem)).toBe(DIGEST);
  });

  it('another key cannot open it', () => {
    const other = newKeyPair();
    expect(() => openSealed(asLog(seal(DIGEST, keys.pubkeyB64)), other.privateKeyPem)).toThrow();
  });

  it('tampering is detected (AES-GCM tag)', () => {
    const line = seal(DIGEST, keys.pubkeyB64);
    const blob = JSON.parse(Buffer.from(line.slice(MARKER.length), 'base64').toString());
    const ct = Buffer.from(blob.ct, 'base64');
    ct[0] ^= 1;
    blob.ct = ct.toString('base64');
    const bad = MARKER + Buffer.from(JSON.stringify(blob)).toString('base64');
    expect(() => openSealed(asLog(bad), keys.privateKeyPem)).toThrow();
  });

  it('refuses weak, non-RSA or garbage keys', () => {
    const small = crypto.generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ type: 'spki', format: 'pem' });
    expect(() => parsePublicKey(Buffer.from(small).toString('base64'))).toThrow(/too small/);
    const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ type: 'spki', format: 'pem' });
    expect(() => parsePublicKey(Buffer.from(ec).toString('base64'))).toThrow();
    expect(() => seal(DIGEST, 'not-a-key')).toThrow();
    expect(() => seal(DIGEST, '')).toThrow();
  });

  it('a log without a sealed line is an error, not an empty digest', () => {
    expect(() => openSealed('2026-12-08T19:05:08Z nothing here', keys.privateKeyPem)).toThrow(/no sealed digest/);
  });
});

describe('fetchDigest (fake gh, no network)', () => {
  it('dispatches with the public key only, finds its run by request id, and opens the log', async () => {
    const calls = [];
    const gh = (args, input) => {
      calls.push({ args, input });
      const p = args.find((a) => a.startsWith('repos/'));
      if (args.includes('POST')) return '';
      if (p.endsWith('/runs?event=workflow_dispatch&per_page=20')) return JSON.stringify({ workflow_runs: [{ id: 1, display_title: 'Health digest other' }, { id: 7, display_title: 'Health digest abc123abc123', status: 'completed', conclusion: 'success' }] });
      if (p.endsWith('/runs/7/jobs')) return JSON.stringify({ jobs: [{ id: 99 }] });
      if (p.endsWith('/jobs/99/logs')) return asLog(seal(DIGEST, keys.pubkeyB64));
      throw new Error(`unexpected ${p}`);
    };
    const out = await fetchDigest({ gh, keys, requestId: 'abc123abc123', sleep: async () => {}, pollMs: 0 });
    expect(out).toBe(DIGEST);
    const body = JSON.parse(calls[0].input);
    expect(body.inputs.pubkey).toBe(keys.pubkeyB64);
    expect(JSON.stringify(body)).not.toContain('PRIVATE KEY');
    expect(body.ref).toBe('main');
  });

  it('a failed run is reported, never silently empty', async () => {
    const gh = (args) => {
      if (args.includes('POST')) return '';
      return JSON.stringify({ workflow_runs: [{ id: 7, display_title: 'Health digest ffff0000ffff', status: 'completed', conclusion: 'failure' }] });
    };
    await expect(fetchDigest({ gh, keys, requestId: 'ffff0000ffff', sleep: async () => {}, pollMs: 0 })).rejects.toThrow(/failure/);
  });

  it('findRun matches on the request id only', () => {
    expect(findRun([{ display_title: 'Health digest aa' }, { display_title: 'Health digest bb', id: 2 }], 'bb').id).toBe(2);
    expect(findRun([], 'bb')).toBe(null);
  });
});

describe('health-digest workflow safety', () => {
  const wf = fs.readFileSync(path.join(REPO_ROOT, '.github/workflows/health-digest.yml'), 'utf8');
  it('manual dispatch only, read-only token, step-level secrets, no artifact, seal-or-nothing', () => {
    expect(wf).toMatch(/workflow_dispatch:/);
    expect(wf).not.toMatch(/\n {2}(push|pull_request|pull_request_target|schedule|workflow_run):/);
    expect(wf).toMatch(/permissions:\s*\n\s+contents: read/);
    expect(wf).not.toMatch(/upload-artifact|GITHUB_STEP_SUMMARY|GITHUB_OUTPUT/);
    expect(wf).toMatch(/^ {10}GRAFANA_READ_TOKEN: \$\{\{ secrets\.GRAFANA_READ_TOKEN \}\}/m);
    expect(wf).toContain('digest-seal.mjs seal --pubkey-b64 "$PUBKEY"');
    expect(wf).toContain('--out "$RUNNER_TEMP/digest.md" > /dev/null'); // the digest is never printed in clear
    expect(wf).not.toMatch(/cat .*digest\.md/);
  });
  it('a failing Grafana query still seals the digest (errexit off before the digest runs)', () => {
    const run = wf.slice(wf.indexOf('run: |'));
    const digestAt = run.indexOf('health-digest.mjs');
    const sealAt = run.indexOf('digest-seal.mjs seal');
    expect(digestAt).toBeGreaterThan(-1);
    // `set +e` must come before the digest call: the step shell is `bash -e`, so without it a non-zero digest exit
    // (EXIT.GRAFANA = every query failed) aborts the step and the caller gets a failed run with nothing sealed.
    const setPlusE = run.indexOf('set +e');
    expect(setPlusE).toBeGreaterThan(-1);
    expect(setPlusE).toBeLessThan(digestAt);
    expect(sealAt).toBeGreaterThan(digestAt);
    expect(run.slice(digestAt, sealAt)).not.toContain('set -e');
  });

  it('no input is interpolated into the shell script', () => {
    const run = wf.slice(wf.indexOf('run: |'));
    expect(run).not.toContain('${{');
  });
});
