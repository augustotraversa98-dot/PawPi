// Brute-force and credential-stuffing throttle for the website's (and the app's) email + password sign-in and sign-up.
//
// The admin console has had its own sign-in limit since 0166 (adminConsoleAuth.js), but the public credentials
// endpoints that Auth.js serves (POST /api/auth/callback/credentials-signin and .../credentials-signup) had none: a
// script could guess passwords for one account, or replay a leaked email:password list, as fast as the server answered.
//
// Every attempt is counted (successful ones too, like the admin console: a real person signs in a handful of times a
// day), in the shared Postgres counter (0113 app_rate_limit_hit), so the limit holds across every Railway instance:
//   • per sender address (IPv4 or IPv6 /64, hashed) in three growing windows — 5 minutes, 1 hour, 1 day — so a
//     sender that keeps going is held back for longer and longer (progressive backoff), and
//   • per account (the email, hashed with the server secret, never stored) in two windows, so spreading the guesses
//     across many addresses does not help either.
// The address limits are generous because many phones share one carrier address. The account limits are what stop
// password guessing; they are short enough that someone who trips them on purpose locks the real owner out for
// minutes, not days, and the owner can still reset the password by email.
//
// A blocked attempt never reaches the password check, so it costs no argon2 work and says nothing about whether the
// account exists or the password was right: the answer is the same for every email. The client is sent back to the
// sign-in page with ?error=TooManyAttempts (the same JSON { url } shape Auth.js uses for a wrong password), which shows
// the "too many attempts" copy in English or Spanish. Fails open: if the counter is unreachable the attempt proceeds.

import { createHmac } from 'node:crypto';
import { anonymousSender } from './senderAddress.js';

export const AUTH_THROTTLE_ERROR = 'TooManyAttempts';

// limit = attempts allowed per window. Bucket names are fixed strings so the counter rows stay readable.
export const AUTH_THROTTLE_LIMITS = {
  signin: {
    sender: [
      { bucket: 'auth_signin_ip_5m', limit: 30, windowSeconds: 5 * 60 },
      { bucket: 'auth_signin_ip_1h', limit: 100, windowSeconds: 60 * 60 },
      { bucket: 'auth_signin_ip_1d', limit: 300, windowSeconds: 24 * 60 * 60 },
    ],
    account: [
      { bucket: 'auth_signin_acct_15m', limit: 10, windowSeconds: 15 * 60 },
      { bucket: 'auth_signin_acct_6h', limit: 30, windowSeconds: 6 * 60 * 60 },
    ],
  },
  signup: {
    sender: [
      { bucket: 'auth_signup_ip_1h', limit: 20, windowSeconds: 60 * 60 },
      { bucket: 'auth_signup_ip_1d', limit: 60, windowSeconds: 24 * 60 * 60 },
    ],
    account: [{ bucket: 'auth_signup_acct_1h', limit: 5, windowSeconds: 60 * 60 }],
  },
};

// The Auth.js credentials callbacks this guards (basePath /api/auth, see __create/index.ts).
const THROTTLED_PATHS = {
  '/api/auth/callback/credentials-signin': 'signin',
  '/api/auth/callback/credentials-signup': 'signup',
};

const MAX_EMAIL_LENGTH = 320;

/** Which throttle applies to this path ('signin' | 'signup'), or null. Trailing slashes and case do not matter. */
export function throttleKindForPath(path) {
  const normalized = String(path ?? '').toLowerCase().replace(/\/+$/, '');
  return THROTTLED_PATHS[normalized] ?? null;
}

/** The account subject: the address trimmed and lower-cased, hashed with the server secret. Never stored readable. */
export function authAccountSubject(email, secret) {
  if (typeof email !== 'string') return null;
  const normalized = email.trim().toLowerCase();
  if (!normalized || normalized.length > MAX_EMAIL_LENGTH) return null;
  return `ae:${createHmac('sha256', String(secret ?? '')).update(normalized).digest('hex').slice(0, 32)}`;
}

/** The origin the visitor used (Railway terminates TLS, so trust the forwarded proto/host like Auth.js's trustHost). */
function publicOrigin(c) {
  const url = new URL(c.req.url);
  const proto = (c.req.header('x-forwarded-proto') || url.protocol.replace(':', '')).split(',')[0].trim();
  const host = (c.req.header('x-forwarded-host') || c.req.header('host') || url.host).split(',')[0].trim();
  return `${proto === 'https' ? 'https' : 'http'}://${host}`;
}

const MESSAGES = {
  en: 'Too many attempts. Wait a few minutes and try again.',
  es: 'Demasiados intentos. Esperá unos minutos y volvé a intentar.',
};

/** The blocked answer, in the shape the Auth.js client reads ({ url }) plus the usual 429 fields. */
export function throttledResponse(c, retryAfterSeconds) {
  const url = `${publicOrigin(c)}/account/signin?error=${AUTH_THROTTLE_ERROR}`;
  const headers = { 'Retry-After': String(retryAfterSeconds), 'Cache-Control': 'no-store' };
  // The Auth.js client always sends this header and reads { url } from the JSON. A plain HTML form post gets a redirect.
  if (c.req.header('x-auth-return-redirect')) {
    return c.json(
      {
        url,
        error: MESSAGES.es,
        code: 'rate_limited',
        message_en: MESSAGES.en,
        message_es: MESSAGES.es,
        retry_after_seconds: retryAfterSeconds,
      },
      429,
      headers,
    );
  }
  return c.redirect(url, 303);
}

// One counted attempt in each bucket; { allowed, retryAfterSeconds }. Fails open, like rateLimit.js.
async function defaultHit(checks) {
  try {
    const { default: sql } = await import('./sql.js');
    let allowed = true;
    let retryAfterSeconds = 0;
    for (const { bucket, subject, limit, windowSeconds } of checks) {
      const [row] = await sql`
        select allowed, retry_after_seconds from app_rate_limit_hit(
          ${bucket}, ${subject}, ${windowSeconds}, ${limit}
        )
      `;
      if (row?.allowed === false) {
        allowed = false;
        retryAfterSeconds = Math.max(retryAfterSeconds, Number(row.retry_after_seconds) || windowSeconds);
      }
    }
    return { allowed, retryAfterSeconds };
  } catch (error) {
    console.error('[authThrottle] counter failed — allowing:', error?.message || error);
    return { allowed: true, retryAfterSeconds: 0 };
  }
}

/** The list of counter checks for one attempt (exported for tests). */
export function throttleChecks(kind, { sender, account }) {
  const limits = AUTH_THROTTLE_LIMITS[kind];
  if (!limits) return [];
  const checks = [];
  if (sender) for (const tier of limits.sender) checks.push({ ...tier, subject: sender });
  if (account) for (const tier of limits.account) checks.push({ ...tier, subject: account });
  return checks;
}

// An attempt whose body names an email we cannot read as one string (an array, an object, a number). Auth.js would
// still hand that value to authorize(), so these attempts share one account bucket instead of escaping the account limit.
const UNREADABLE_EMAIL = Symbol('unreadable-email');
const UNREADABLE_ACCOUNT = 'ae:unreadable';

/**
 * The email an attempt is for, read the way Auth.js reads the body (@auth/core lib/utils/web.js getBody): JSON when the
 * content type says application/json, otherwise form fields. Auth.js accepts BOTH, so reading only form fields let a
 * script post JSON and skip the per-account limit, keeping only the per-address one, which a botnet spreads thin.
 * Returns a string, null (no email at all), or UNREADABLE_EMAIL.
 */
export async function readAttemptEmail(request) {
  try {
    const type = (request.headers.get('content-type') || '').toLowerCase();
    const text = await request.text();
    if (type.includes('application/json')) {
      const body = JSON.parse(text);
      const value = body && typeof body === 'object' ? body.email : undefined;
      if (value === undefined || value === null) return null;
      return typeof value === 'string' ? value : UNREADABLE_EMAIL;
    }
    const params = new URLSearchParams(text);
    if (params.getAll('email').length > 1) return UNREADABLE_EMAIL;
    return params.get('email');
  } catch {
    return null;
  }
}

/**
 * Hono middleware. Register BEFORE the /api/auth/* handler in __create/index.ts.
 * @param {object} [deps]
 * @param {(checks: Array<{bucket:string,subject:string,limit:number,windowSeconds:number}>) => Promise<{allowed:boolean,retryAfterSeconds:number}>} [deps.hit]
 */
export function authThrottle({ hit = defaultHit, env = process.env } = {}) {
  return async (c, next) => {
    if (c.req.method !== 'POST') return next();
    const kind = throttleKindForPath(c.req.path);
    if (!kind) return next();

    // Read a CLONE so the auth handler still gets the body.
    const email = await readAttemptEmail(c.req.raw.clone());

    const checks = throttleChecks(kind, {
      sender: anonymousSender(c.req.raw),
      account: email === UNREADABLE_EMAIL ? UNREADABLE_ACCOUNT : authAccountSubject(email, env.AUTH_SECRET),
    });
    if (checks.length === 0) return next();

    const { allowed, retryAfterSeconds } = await hit(checks);
    if (allowed) return next();

    console.warn(`[authThrottle] ${kind} blocked (retry in ${retryAfterSeconds}s)`);
    return throttledResponse(c, retryAfterSeconds || 60);
  };
}
