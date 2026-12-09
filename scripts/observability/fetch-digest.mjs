#!/usr/bin/env node
// Get the production health digest from a session that has NO Grafana token (the scheduled health sweep and nightly run).
// Node >= 18, uses the `gh` CLI that those sessions already have.  Prints the Markdown digest on stdout.
//
//   node scripts/observability/fetch-digest.mjs [--hours 6]
//
// How: makes a one-time RSA key pair in memory, dispatches .github/workflows/health-digest.yml with ONLY the public key, waits
// for the run, reads its job log (public repo: the log only ever holds the sealed blob) and decrypts it with the private key,
// which is never written to disk. Exit 0 ok | 1 usage | 3 the workflow failed or timed out (the reason is printed).

import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { newKeyPair, openSealed } from './digest-seal.mjs';

export const REPO = 'augustotraversa98-dot/PawPi';
export const WORKFLOW = 'health-digest.yml';

const ghDefault = (args, input) => execFileSync('gh', ['api', ...args], { encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 });

/** Pick our run among recent dispatches by the request id carried in its title. */
export function findRun(runs, requestId) {
  return (runs || []).find((r) => typeof r.display_title === 'string' && r.display_title.includes(requestId)) || null;
}

export async function fetchDigest({ hours = 6, gh = ghDefault, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), timeoutMs = 8 * 60_000, pollMs = 10_000, keys = newKeyPair(), requestId = crypto.randomBytes(6).toString('hex') } = {}) {
  const body = JSON.stringify({ ref: 'main', inputs: { pubkey: keys.pubkeyB64, hours: String(hours), request_id: requestId } });
  gh(['-X', 'POST', `repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, '--input', '-'], body);
  const deadline = Date.now() + timeoutMs;
  let run = null;
  while (Date.now() < deadline) {
    await sleep(pollMs);
    if (!run) {
      const list = JSON.parse(gh([`repos/${REPO}/actions/workflows/${WORKFLOW}/runs?event=workflow_dispatch&per_page=20`]));
      run = findRun(list.workflow_runs, requestId);
      if (!run) continue;
    } else {
      run = JSON.parse(gh([`repos/${REPO}/actions/runs/${run.id}`]));
    }
    if (run.status !== 'completed') continue;
    if (run.conclusion !== 'success') throw new Error(`health-digest run ${run.html_url || run.id} ended: ${run.conclusion}`);
    const jobs = JSON.parse(gh([`repos/${REPO}/actions/runs/${run.id}/jobs`])).jobs || [];
    if (!jobs.length) throw new Error('health-digest run has no jobs');
    const log = gh([`repos/${REPO}/actions/jobs/${jobs[0].id}/logs`]);
    return openSealed(log, keys.privateKeyPem);
  }
  throw new Error(`health-digest run for request ${requestId} did not finish within ${Math.round(timeoutMs / 60000)} min`);
}

export async function main(argv = process.argv.slice(2)) {
  let hours = 6;
  if (argv[0] === '--hours') hours = Number(argv[1]);
  else if (argv.length) {
    console.error('usage: fetch-digest.mjs [--hours N]');
    return 1;
  }
  if (!Number.isInteger(hours) || hours < 1 || hours > 168) {
    console.error('--hours must be an integer 1..168');
    return 1;
  }
  try {
    process.stdout.write(await fetchDigest({ hours }));
    return 0;
  } catch (e) {
    console.error(`could not get the digest: ${e.message}`);
    return 3;
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().then((code) => process.exit(code));
}
