// Second factor for the admin console sign-in: a 6-digit code from an authenticator app (TOTP, RFC 6238).
//
// Why: the console can ban accounts, approve who owns a business and read account metadata. Before this, a phished or
// reused admin password was enough for all of it (docs/admin-console-next.md, section 1; docs/admin-console-2fa.md).
//
// What lives here:
//   - the TOTP maths (HMAC-SHA1, 30-second steps, 6 digits, one step of clock drift either way), base32, otpauth URI;
//   - encryption of the stored secret (AES-256-GCM, key ADMIN_TOTP_KEY, "enc:v1:" prefix like payments/tokenCrypto.js);
//   - single-use recovery codes (only an HMAC of each is stored);
//   - the database store (table admin_totp, migration 0189). Every query runs with the admin's own identity stamped, so
//     the table's owner-only RLS policy applies: nobody, the app included, reads another admin's secret.
//
// It is OFF (the sign-in behaves exactly as before) until BOTH: ADMIN_TOTP_KEY is set to a 32-byte key, and migration
// 0189 is applied. Once on, every console role must pass the second factor; an admin without one enrols at the next
// sign-in. Losing the phone: use a recovery code, or the SQL reset in docs/admin-console-2fa.md.

import crypto from 'node:crypto';

export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;
// Accept the previous and the next step too (a phone clock a little off).
export const TOTP_DRIFT_STEPS = 1;
export const RECOVERY_CODE_COUNT = 10;

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text) {
  const clean = String(text ?? '').toUpperCase().replace(/[\s=-]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const i = BASE32.indexOf(ch);
    if (i === -1) throw new Error('invalid base32');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** A new random secret (160 bits, the RFC's recommended size for SHA-1), base32. */
export const generateTotpSecret = () => base32Encode(crypto.randomBytes(20));

export function hotp(secretBuffer, counter) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = crypto.createHmac('sha1', secretBuffer).update(msg).digest();
  const offset = mac[mac.length - 1] & 0x0f;
  const bin = (mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** TOTP_DIGITS;
  return String(bin).padStart(TOTP_DIGITS, '0');
}

export const totpStep = (nowMs = Date.now()) => Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);

/** The code for a step (tests and the enrolment check). */
export const totpCode = (secretB32, step) => hotp(base32Decode(secretB32), step);

/** Digits only, spaces/dashes removed. */
export const normalizeTotpInput = (value) => String(value ?? '').replace(/[\s-]/g, '');

/**
 * The step a code matches, or null. A code is accepted only for a step AFTER `lastUsedStep` (a code can never be used
 * twice, not even inside its own 30 seconds). Comparison is constant-time.
 */
export function verifyTotp(secretB32, input, { nowMs = Date.now(), lastUsedStep = null } = {}) {
  const code = normalizeTotpInput(input);
  if (!/^\d{6}$/.test(code)) return null;
  let secret;
  try {
    secret = base32Decode(secretB32);
  } catch {
    return null;
  }
  if (secret.length === 0) return null;
  const now = totpStep(nowMs);
  let matched = null;
  for (let step = now - TOTP_DRIFT_STEPS; step <= now + TOTP_DRIFT_STEPS; step += 1) {
    const expected = hotp(secret, step);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(code)) && matched == null) matched = step;
  }
  if (matched == null) return null;
  if (lastUsedStep != null && Number(lastUsedStep) >= matched) return null;
  return matched;
}

export function otpauthUri({ secret, account, issuer }) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// The key (ADMIN_TOTP_KEY): 32 bytes, 64 hex chars or base64. Unset or malformed = the second factor is off.

export function loadTotpKey(env = process.env) {
  const raw = String(env.ADMIN_TOTP_KEY ?? '').trim();
  if (!raw) return null;
  const key = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  return key.length === 32 ? key : null;
}

const ENC_PREFIX = 'enc:v1:';

export function encryptSecret(plain, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return ENC_PREFIX + Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64');
}

/** The secret, or null when it cannot be read with this key (wrong key, tampered, not ours). */
export function decryptSecret(stored, key) {
  const text = String(stored ?? '');
  if (!text.startsWith(ENC_PREFIX)) return null;
  try {
    const raw = Buffer.from(text.slice(ENC_PREFIX.length), 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Recovery codes: 10 single-use codes like "k7q2m-x9fpa" (50 random bits each). Only an HMAC (keyed with ADMIN_TOTP_KEY)
// is stored, so a database copy cannot be turned back into codes.

const RECOVERY_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789'; // no 0/o/1/l

export function generateRecoveryCodes(count = RECOVERY_CODE_COUNT) {
  return Array.from({ length: count }, () => {
    const bytes = crypto.randomBytes(10);
    const chars = Array.from(bytes, (b) => RECOVERY_ALPHABET[b & 31]).join('');
    return `${chars.slice(0, 5)}-${chars.slice(5)}`;
  });
}

export const normalizeRecoveryCode = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

export const hashRecoveryCode = (code, key) =>
  crypto.createHmac('sha256', key).update(`recovery:${normalizeRecoveryCode(code)}`).digest('hex');

/** True when the input looks like a recovery code rather than a 6-digit code. */
export const looksLikeRecoveryCode = (value) => normalizeRecoveryCode(value).length === 10 && !/^\d+$/.test(normalizeRecoveryCode(value));

// ---------------------------------------------------------------------------------------------------------------------
// The database store (migration 0189). Each call runs in its own short transaction with the admin's identity stamped,
// so RLS (own row only) applies. Throws on a database error; the sign-in turns that into "Something went wrong".

export function createTotpStore({ getSql = async () => (await import('./sql.js')).default } = {}) {
  let ready = false;

  async function asAdmin(profileId, fn) {
    const sql = await getSql();
    return sql.begin(async (tx) => {
      await tx`select set_config('app.current_user_id', ${String(profileId)}, true)`;
      return fn(tx);
    });
  }

  return {
    /** Whether migration 0189 is applied. Once seen it stays (migrations are not rolled back). */
    async ready() {
      if (ready) return true;
      const sql = await getSql();
      const [row] = await sql`select to_regclass('public.admin_totp') is not null as ready`;
      ready = row?.ready === true;
      return ready;
    },

    /** { secretEnc, confirmed, lastUsedStep, recoveryHashes } or null (no row). */
    async load(profileId) {
      return asAdmin(profileId, async (tx) => {
        const [row] = await tx`
          select secret_enc, confirmed_at, last_used_step, recovery_hashes
          from admin_totp where user_id = ${profileId}
        `;
        if (!row) return null;
        return {
          secretEnc: row.secret_enc,
          confirmed: row.confirmed_at != null,
          lastUsedStep: row.last_used_step == null ? null : Number(row.last_used_step),
          recoveryHashes: row.recovery_hashes ?? [],
        };
      });
    },

    /** Starts (or restarts) an enrolment. Never touches a confirmed row. */
    async startEnrolment(profileId, secretEnc) {
      return asAdmin(profileId, async (tx) => {
        await tx`
          insert into admin_totp (user_id, secret_enc)
          values (${profileId}, ${secretEnc})
          on conflict (user_id) do update
            set secret_enc = excluded.secret_enc, created_at = now()
            where admin_totp.confirmed_at is null
        `;
      });
    },

    /** Confirms an enrolment with the step of the first valid code. True when this call confirmed it. */
    async confirm(profileId, step, recoveryHashes) {
      return asAdmin(profileId, async (tx) => {
        const rows = await tx`
          update admin_totp
             set confirmed_at = now(), last_used_step = ${step}, recovery_hashes = ${recoveryHashes}::text[]
           where user_id = ${profileId} and confirmed_at is null
          returning user_id
        `;
        return rows.length === 1;
      });
    },

    /** Records a used step. False when that step (or a later one) was already used: a replayed code. */
    async useStep(profileId, step) {
      return asAdmin(profileId, async (tx) => {
        const rows = await tx`
          update admin_totp set last_used_step = ${step}
           where user_id = ${profileId} and confirmed_at is not null
             and (last_used_step is null or last_used_step < ${step})
          returning user_id
        `;
        return rows.length === 1;
      });
    },

    /** Spends one recovery code. False when it is not (or no longer) one of the account's codes. */
    async useRecoveryCode(profileId, hash) {
      return asAdmin(profileId, async (tx) => {
        const rows = await tx`
          update admin_totp set recovery_hashes = array_remove(recovery_hashes, ${hash}::text)
           where user_id = ${profileId} and confirmed_at is not null and ${hash}::text = any (recovery_hashes)
          returning user_id
        `;
        return rows.length === 1;
      });
    },
  };
}
