#!/usr/bin/env node
// Seal / open the health digest so it can travel through a PUBLIC GitHub Actions log.  Node >= 18, ZERO dependencies.
//
// Why: the scheduled Claude sessions (health sweep, nightly run) cannot see GitHub secrets, and this repo is public, so the
// workflow that holds GRAFANA_READ_TOKEN may not print the digest in clear. The caller makes a fresh RSA key pair per request,
// sends ONLY the public key as a workflow_dispatch input, and the workflow prints the digest encrypted to it (RSA-OAEP-SHA256
// wraps a random AES-256-GCM key). Only the caller, who never stored its private key anywhere, can read it.
//
//   node scripts/observability/digest-seal.mjs seal --pubkey-b64 <base64 PEM>  < digest.md   prints one line: PAWPI_SEALED_DIGEST:<blob>
//   (fetch-digest.mjs opens it; see `openSealed`)

import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MARKER = 'PAWPI_SEALED_DIGEST:';
export const MIN_RSA_BITS = 2048;

/** Parse + validate a base64-encoded PEM public key. Throws on anything but RSA >= 2048 bits. */
export function parsePublicKey(pubkeyB64) {
  if (typeof pubkeyB64 !== 'string' || pubkeyB64.length < 100 || pubkeyB64.length > 4000) throw new Error('public key missing or wrong size');
  const pem = Buffer.from(pubkeyB64, 'base64').toString('utf8');
  if (!/^-----BEGIN PUBLIC KEY-----[\s\S]+-----END PUBLIC KEY-----\s*$/.test(pem)) throw new Error('not a PEM public key');
  const key = crypto.createPublicKey(pem);
  if (key.asymmetricKeyType !== 'rsa') throw new Error('only RSA keys are accepted');
  const bits = key.asymmetricKeyDetails?.modulusLength ?? 0;
  if (bits < MIN_RSA_BITS) throw new Error(`RSA key too small (${bits} bits, need >= ${MIN_RSA_BITS})`);
  return key;
}

export function seal(plaintext, pubkeyB64) {
  const key = parsePublicKey(pubkeyB64);
  const aesKey = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
  const ct = Buffer.concat([cipher.update(Buffer.from(String(plaintext), 'utf8')), cipher.final()]);
  const wrapped = crypto.publicEncrypt({ key, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, aesKey);
  const blob = { v: 1, k: wrapped.toString('base64'), iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ct: ct.toString('base64') };
  return MARKER + Buffer.from(JSON.stringify(blob)).toString('base64');
}

/** Find the sealed line in a (timestamp-prefixed) Actions log and decrypt it with the caller's private key. */
export function openSealed(logText, privateKeyPem) {
  const re = new RegExp(`${MARKER}([A-Za-z0-9+/=]{40,})\\s*$`);
  const hits = String(logText).split(/\r?\n/).map((l) => re.exec(l)).filter(Boolean);
  if (!hits.length) throw new Error('no sealed digest in the log');
  const blob = JSON.parse(Buffer.from(hits[hits.length - 1][1], 'base64').toString('utf8'));
  if (blob.v !== 1) throw new Error('unknown sealed format');
  const aesKey = crypto.privateDecrypt({ key: privateKeyPem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(blob.k, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, Buffer.from(blob.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(blob.ct, 'base64')), decipher.final()]).toString('utf8');
}

export function newKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 3072 });
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' });
  return { pubkeyB64: Buffer.from(pubPem).toString('base64'), privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

export async function main(argv = process.argv.slice(2)) {
  if (argv[0] !== 'seal' || argv[1] !== '--pubkey-b64' || !argv[2]) {
    console.error('usage: digest-seal.mjs seal --pubkey-b64 <base64 PEM> < digest.md');
    return 1;
  }
  try {
    const text = await readStdin();
    console.log(seal(text, argv[2]));
    return 0;
  } catch (e) {
    console.error(`refusing to seal: ${e.message}`); // never falls back to printing the digest in clear
    return 1;
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().then((code) => process.exit(code));
}
