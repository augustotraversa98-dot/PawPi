// The admin console's own sign-in, and the server-side guard in front of everything the console is made of.
//
// Why it exists (admin console night run, problems 2 and 3):
//   - Signed-out visitors of the admin host saw a preview of the console (tabs, titles, queue headings) before the
//     sign-in: the page shell and its JavaScript were served to anyone, and only the data was gated.
//   - "Sign in" led to the shared BUSINESS sign-in (create account, Google, Apple, "get the app").
//
// Where it runs: with the gate ON (ADMIN_CONSOLE_HOST set) on the admin host only; the public host already 404s every
// console path. With the gate OFF (the console still lives on every host) it serves /signin and /signout and guards the
// console pages (also the old /admin/moderation) on every host, but not the built files, which the public site shares,
// and it never removes a session cookie there (a business that opens /moderation on www is not signed out).
//
// What it does:
//   - GET /signin is a small server-rendered page: email + password, nothing else. No script at all, so it needs none of
//     the app's JavaScript (and the admin CSP already allows none from anywhere else). EN + ES.
//   - POST /signin checks the password itself (the same check as the website's credentials sign-in), is rate limited per
//     sender and per account (Postgres counter, 0113), answers every failure with the same generic message, and sets the
//     session cookie ONLY when the account passes app_is_admin(). A valid non-admin account gets a plain "No access" page
//     and no session (any session cookie it carried is removed).
//   - POST /signout removes the admin host's session cookie.
//   - Console pages (ADMIN_PAGE_PATHS), their React Router data requests, the built JS/CSS (/assets), fonts, images and the
//     route manifest are served only once the server has confirmed an admin session. Without one: pages redirect to
//     /signin?callbackUrl=<that page>, everything else is a 404. A signed-in non-admin gets "No access" and is signed out.
//     So no response to a visitor without an admin session contains anything of the console.
//   - callbackUrl is reduced to a path on the console allowlist; anything else becomes the home path. It can never point
//     at another host (www included).
//
// The session cookie it sets is the ordinary Auth.js session JWT (same secret, same salt, same name), so every existing
// check (auth(), the /api session guard, token revocation) reads it unchanged. It lives 12 hours at most on this host.

import { createHmac, randomBytes } from 'node:crypto';
import { adminEmailAllowed, adminEmailDomains } from './adminEmailDomain.js';
import { getToken as authGetToken, encode as authEncode, decode as authDecode } from '@auth/core/jwt';
import QRCode from 'qrcode';
import {
  ADMIN_HOME_PATH,
  ADMIN_PAGE_PATHS,
  ADMIN_ROBOTS_TAG,
  NOT_FOUND_TEXT,
  adminHostFromEnv,
  isAdminHostRequest,
  normalizeRequestPath,
} from './adminHost.js';
import { isValidAuthUserId } from './authUserId.js';
import { anonymousSender } from './senderAddress.js';
import { expiredSessionCookies } from './sessionCookie.js';
import { resolveJwtLifetimes } from './sessionGuard.js';
import {
  createTotpStore,
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  loadTotpKey,
  looksLikeRecoveryCode,
  otpauthUri,
  verifyTotp,
} from './adminTotp.js';

export const ADMIN_SIGNIN_PATH = '/signin';
export const ADMIN_SIGNOUT_PATH = '/signout';

// The longest an admin-host session lasts, whatever AUTH_JWT_MAX_AGE_SECONDS says for the app.
export const ADMIN_SESSION_MAX_AGE_SECONDS = 12 * 60 * 60;

// Sign-in attempts: per sender address and per account (the address of the account is hashed with the server secret,
// never stored). Generous for a person, useless for guessing.
export const ADMIN_SIGNIN_LIMIT = { limit: 10, windowSeconds: 15 * 60 };

// Second step (adminTotp.js): how long the "password was right, now the code" state lives, and its own attempt limit
// (per sender and per account), on top of the password limit above.
export const ADMIN_2FA_PENDING_SECONDS = 10 * 60;
export const ADMIN_2FA_LIMIT = { limit: 10, windowSeconds: 15 * 60 };
const PENDING_SALT = 'pawpi-admin-2fa-pending';

const MAX_EMAIL_LENGTH = 320;
const MAX_PASSWORD_LENGTH = 1024;

// ---------------------------------------------------------------------------------------------------------------------
// Copy (EN + ES). Generic on purpose: no business, app or product wording.

export const ADMIN_SIGNIN_COPY = {
  en: {
    title: 'Sign in',
    email: 'Email',
    password: 'Password',
    submit: 'Sign in',
    invalid: 'The email or password is incorrect.',
    tooMany: 'Too many attempts. Wait a few minutes and try again.',
    failed: 'Something went wrong. Try again.',
    noAccessTitle: 'No access',
    noAccessBody: "This account can't use this site. You have been signed out.",
    otherAccount: 'Sign in with another account',
    switchLang: 'Español',
    switchLangCode: 'es',
    codeTitle: 'Enter your code',
    codeLabel: '6-digit code',
    codeHelp: 'Open your authenticator app and type the code it shows. Lost your phone? Type one of your recovery codes instead.',
    verify: 'Verify',
    codeInvalid: "That code didn't work. Check it and try again.",
    expired: 'Your sign-in took too long. Sign in again.',
    setupTitle: 'Set up your second step',
    setupBody:
      'From now on this site asks for a code from an authenticator app after your password. Scan this QR code with the app, then type the 6-digit code it shows.',
    setupManual: "Can't scan it? Add this key in the app by hand:",
    recoveryTitle: 'Save your recovery codes',
    recoveryBody:
      "If you lose your phone, each of these codes signs you in once instead of the 6-digit code. Save them in your password manager now: they won't be shown again.",
    continue: 'I saved them, continue',
  },
  es: {
    title: 'Iniciar sesión',
    email: 'Correo electrónico',
    password: 'Contraseña',
    submit: 'Iniciar sesión',
    invalid: 'El correo o la contraseña no son correctos.',
    tooMany: 'Demasiados intentos. Esperá unos minutos y volvé a intentar.',
    failed: 'Algo salió mal. Volvé a intentar.',
    noAccessTitle: 'Sin acceso',
    noAccessBody: 'Esta cuenta no puede usar este sitio. Cerramos tu sesión.',
    otherAccount: 'Iniciar sesión con otra cuenta',
    switchLang: 'English',
    switchLangCode: 'en',
    codeTitle: 'Ingresá tu código',
    codeLabel: 'Código de 6 dígitos',
    codeHelp: 'Abrí tu app de autenticación y escribí el código que muestra. ¿Perdiste el teléfono? Escribí uno de tus códigos de recuperación.',
    verify: 'Verificar',
    codeInvalid: 'Ese código no funcionó. Revisalo y volvé a intentar.',
    expired: 'Tu inicio de sesión tardó demasiado. Volvé a iniciar sesión.',
    setupTitle: 'Configurá tu segundo paso',
    setupBody:
      'Desde ahora este sitio pide un código de una app de autenticación después de tu contraseña. Escaneá este código QR con la app y escribí el código de 6 dígitos que muestra.',
    setupManual: '¿No podés escanearlo? Agregá esta clave a mano en la app:',
    recoveryTitle: 'Guardá tus códigos de recuperación',
    recoveryBody:
      'Si perdés el teléfono, cada uno de estos códigos te deja entrar una vez en lugar del código de 6 dígitos. Guardalos ahora en tu gestor de contraseñas: no se van a volver a mostrar.',
    continue: 'Ya los guardé, continuar',
  },
};

// ?lang= wins; otherwise English only when the browser prefers English over Spanish (the repo default is Spanish).
export function pickAdminLang(request, explicit) {
  const wanted = String(explicit ?? '').trim().toLowerCase();
  if (wanted === 'en' || wanted === 'es') return wanted;
  const header = String(request?.headers?.get?.('accept-language') ?? '').toLowerCase();
  const rank = (code) => {
    const i = header.split(',').findIndex((part) => part.trim().startsWith(code));
    return i === -1 ? Infinity : i;
  };
  return rank('en') < rank('es') ? 'en' : 'es';
}

// ---------------------------------------------------------------------------------------------------------------------
// callbackUrl: a console path from the allowlist, or the home path. Never a host, never a query.

export function safeAdminCallbackPath(value) {
  const text = String(value ?? '').trim();
  if (!text.startsWith('/') || text.startsWith('//') || text.startsWith('/\\')) return ADMIN_HOME_PATH;
  let url;
  try {
    url = new URL(text, 'https://admin.invalid');
  } catch {
    return ADMIN_HOME_PATH;
  }
  if (url.origin !== 'https://admin.invalid') return ADMIN_HOME_PATH;
  const path = normalizeRequestPath(url.pathname);
  return ADMIN_PAGE_PATHS.includes(path) ? path : ADMIN_HOME_PATH;
}

// ---------------------------------------------------------------------------------------------------------------------
// HTML

const escapeHtml = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

// Approved brand colours only (cream background, warm brown text, coral action). No logo and no product name: the page
// is deliberately anonymous.
const PAGE_STYLE = `
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#FFF7EF;color:#3B241B;
font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:16px}
main{width:100%;max-width:360px;background:#fff;border:1px solid #F1E2D3;border-radius:20px;padding:28px 24px}
h1{font-size:22px;margin:0 0 20px}
label{display:block;font-size:14px;font-weight:600;margin:0 0 14px}
input{display:block;width:100%;margin-top:6px;padding:11px 12px;font-size:16px;border:1px solid #E7D3C2;border-radius:12px;
background:#fff;color:#3B241B}
button,.button{display:block;width:100%;margin-top:6px;padding:12px;font-size:16px;font-weight:700;border:0;border-radius:12px;
background:#FF6F61;color:#fff;cursor:pointer;text-align:center;text-decoration:none}
.error{background:#FFF1EE;color:#3B241B;border-radius:12px;padding:10px 12px;font-size:14px;margin:0 0 16px}
.lang{margin:18px 0 0;text-align:center;font-size:13px}
.lang a{color:#3B241B}
p{line-height:1.5}
.qr{display:block;width:200px;height:200px;margin:0 auto 14px}
.qr svg{width:200px;height:200px}
.key{font-family:ui-monospace,Menlo,monospace;font-size:14px;word-break:break-all;background:#FFF7EF;border-radius:10px;padding:8px 10px}
.codes{font-family:ui-monospace,Menlo,monospace;font-size:15px;columns:2;padding:0;list-style:none;margin:0 0 16px}
.codes li{padding:3px 0}
`;

function page({ lang, title, body }) {
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="${ADMIN_ROBOTS_TAG}">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(title)}</title>
<style>${PAGE_STYLE}</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>`;
}

export function renderSignInPage({ lang, csrf, callbackPath, error }) {
  const t = ADMIN_SIGNIN_COPY[lang] ?? ADMIN_SIGNIN_COPY.es;
  const other = ADMIN_SIGNIN_COPY[t.switchLangCode];
  const switchHref = `${ADMIN_SIGNIN_PATH}?lang=${t.switchLangCode}&callbackUrl=${encodeURIComponent(callbackPath)}`;
  const message = error ? `<p class="error" role="alert">${escapeHtml(t[error] ?? t.failed)}</p>` : '';
  return page({
    lang,
    title: t.title,
    body: `<h1>${escapeHtml(t.title)}</h1>
${message}<form method="post" action="${ADMIN_SIGNIN_PATH}">
<input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
<input type="hidden" name="callbackUrl" value="${escapeHtml(callbackPath)}">
<input type="hidden" name="lang" value="${lang}">
<label>${escapeHtml(t.email)}<input type="email" name="email" autocomplete="username" required maxlength="${MAX_EMAIL_LENGTH}"></label>
<label>${escapeHtml(t.password)}<input type="password" name="password" autocomplete="current-password" required maxlength="${MAX_PASSWORD_LENGTH}"></label>
<button type="submit">${escapeHtml(t.submit)}</button>
</form>
<p class="lang"><a href="${escapeHtml(switchHref)}" lang="${t.switchLangCode}">${escapeHtml(other ? t.switchLang : '')}</a></p>`,
  });
}

export function renderNoAccessPage({ lang }) {
  const t = ADMIN_SIGNIN_COPY[lang] ?? ADMIN_SIGNIN_COPY.es;
  return page({
    lang,
    title: t.noAccessTitle,
    body: `<h1>${escapeHtml(t.noAccessTitle)}</h1>
<p>${escapeHtml(t.noAccessBody)}</p>
<a class="button" href="${ADMIN_SIGNIN_PATH}?lang=${lang}">${escapeHtml(t.otherAccount)}</a>`,
  });
}

function hiddenFields({ csrf, callbackPath, lang, step }) {
  return `<input type="hidden" name="csrf" value="${escapeHtml(csrf)}">
<input type="hidden" name="callbackUrl" value="${escapeHtml(callbackPath)}">
<input type="hidden" name="lang" value="${lang}">
<input type="hidden" name="step" value="${step}">`;
}

const codeInput = (t) =>
  `<label>${escapeHtml(t.codeLabel)}<input type="text" name="code" inputmode="numeric" autocomplete="one-time-code" required maxlength="20" autofocus></label>`;

// The second step for an enrolled admin: the 6-digit code (or a recovery code).
export function renderCodePage({ lang, csrf, callbackPath, error }) {
  const t = ADMIN_SIGNIN_COPY[lang] ?? ADMIN_SIGNIN_COPY.es;
  const message = error ? `<p class="error" role="alert">${escapeHtml(t[error] ?? t.failed)}</p>` : '';
  return page({
    lang,
    title: t.codeTitle,
    body: `<h1>${escapeHtml(t.codeTitle)}</h1>
${message}<p>${escapeHtml(t.codeHelp)}</p>
<form method="post" action="${ADMIN_SIGNIN_PATH}">
${hiddenFields({ csrf, callbackPath, lang, step: 'code' })}
${codeInput(t)}
<button type="submit">${escapeHtml(t.verify)}</button>
</form>`,
  });
}

// Enrolment: the QR (an inline SVG drawn on the server: no script, nothing loaded from elsewhere), the key as text, and
// the first code, which proves the app was set up before the second step is switched on for the account.
export function renderSetupPage({ lang, csrf, callbackPath, error, secret, qrSvg }) {
  const t = ADMIN_SIGNIN_COPY[lang] ?? ADMIN_SIGNIN_COPY.es;
  const message = error ? `<p class="error" role="alert">${escapeHtml(t[error] ?? t.failed)}</p>` : '';
  const grouped = String(secret).replace(/(.{4})/g, '$1 ').trim();
  return page({
    lang,
    title: t.setupTitle,
    body: `<h1>${escapeHtml(t.setupTitle)}</h1>
${message}<p>${escapeHtml(t.setupBody)}</p>
<div class="qr" role="img" aria-label="QR">${qrSvg}</div>
<p>${escapeHtml(t.setupManual)}</p>
<p class="key">${escapeHtml(grouped)}</p>
<form method="post" action="${ADMIN_SIGNIN_PATH}">
${hiddenFields({ csrf, callbackPath, lang, step: 'setup' })}
${codeInput(t)}
<button type="submit">${escapeHtml(t.verify)}</button>
</form>`,
  });
}

// Shown once, right after enrolment (the session cookie is set on this response).
export function renderRecoveryCodesPage({ lang, codes, callbackPath }) {
  const t = ADMIN_SIGNIN_COPY[lang] ?? ADMIN_SIGNIN_COPY.es;
  return page({
    lang,
    title: t.recoveryTitle,
    body: `<h1>${escapeHtml(t.recoveryTitle)}</h1>
<p>${escapeHtml(t.recoveryBody)}</p>
<ul class="codes">${codes.map((code) => `<li>${escapeHtml(code)}</li>`).join('')}</ul>
<a class="button" href="${escapeHtml(callbackPath)}">${escapeHtml(t.continue)}</a>`,
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Cookies

const isSecure = (c, env) =>
  Boolean(String(env.AUTH_URL ?? '').startsWith('https') || c.req.header('x-forwarded-proto') === 'https');

const sessionCookieName = (secure) => (secure ? '__Secure-authjs.session-token' : 'authjs.session-token');
const csrfCookieName = (secure) => (secure ? '__Host-pawpi-admin-signin' : 'pawpi-admin-signin');
const pendingCookieName = (secure) => (secure ? '__Host-pawpi-admin-2fa' : 'pawpi-admin-2fa');

function readCookie(c, name) {
  for (const part of String(c.req.header('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

// Removes the session cookie under both names (and any .0/.1 parts the request carried).
function clearSessionCookies(c, headers) {
  const present = String(c.req.header('cookie') ?? '');
  const names = `${present}; authjs.session-token=; __Secure-authjs.session-token=`;
  const seen = new Set();
  for (const cookie of expiredSessionCookies(names)) {
    const name = cookie.split('=')[0];
    if (seen.has(name)) continue;
    seen.add(name);
    headers.append('Set-Cookie', cookie);
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Responses. Every one of them is private and never cached (adminHost.js also marks them noindex).

function htmlResponse(html, status, extraHeaders) {
  const headers = new Headers({
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': ADMIN_ROBOTS_TAG,
  });
  extraHeaders?.(headers);
  return new Response(html, { status, headers });
}

const plain = (status, text) =>
  new Response(text, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': ADMIN_ROBOTS_TAG },
  });

const redirect = (location, status = 302, extraHeaders) => {
  const headers = new Headers({ Location: location, 'Cache-Control': 'no-store', 'X-Robots-Tag': ADMIN_ROBOTS_TAG });
  extraHeaders?.(headers);
  return new Response(null, { status, headers });
};

// ---------------------------------------------------------------------------------------------------------------------
// What a path on the admin host is.

const STATIC_PREFIXES = ['/assets/', '/fonts/', '/images/'];
const ALWAYS_PUBLIC_FILES = new Set(['/favicon.png', '/favicon.ico']);

// While the gate is off the console still answers on every host, at its old path too.
const LEGACY_PAGE_PATHS = ['/admin/moderation'];

// 'page' | 'data' | 'static' | null (not the guard's business). `withStatic` = also the built files (admin host only: on
// the public site they are shared with every other page). `legacy` = also the old /admin/moderation page.
export function consoleResourceKind(rawPath, { withStatic = true, legacy = false } = {}) {
  const raw = String(rawPath ?? '');
  const p = normalizeRequestPath(raw);
  if (ALWAYS_PUBLIC_FILES.has(p)) return null;
  if (ADMIN_PAGE_PATHS.includes(p) || (legacy && LEGACY_PAGE_PATHS.includes(p))) {
    return /\.data$/i.test(raw.replace(/\/+$/, '')) ? 'data' : 'page';
  }
  if (!withStatic) return null;
  if (p === '/__manifest' || p === '/_root' || STATIC_PREFIXES.some((prefix) => p.startsWith(prefix))) return 'static';
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Default dependencies (production). Each is injectable for tests.

// The caller's admin standing: { authUserId, profileId, isAdmin }. Throws on a database problem (the guard then fails
// closed). Runs in its own short transaction so app_is_admin() sees the caller's identity.
async function defaultLookupAdmin(authUserId) {
  const { default: sql } = await import('./sql.js');
  return sql.begin(async (tx) => {
    const rows = await tx`
      select id, set_config('app.current_user_id', id::text, true) as stamped
      from user_profiles
      where auth_user_id = ${authUserId}
      limit 1
    `;
    if (rows.length === 0) return { authUserId, profileId: null, isAdmin: false };
    const [{ is_admin: isAdmin }] = await tx`select app_is_admin() as is_admin`;
    return { authUserId, profileId: rows[0].id, isAdmin: isAdmin === true };
  });
}

async function defaultIsTokenRevoked(sub, iat) {
  const { isTokenRevoked } = await import('./tokenRevocation.js');
  return isTokenRevoked(sub, iat);
}

// One counted attempt per subject; false when any subject is over the limit. Fails open (a counter that blocks every
// admin when the database hiccups is worse than none), like rateLimit.js.
async function defaultRateLimit(subjects, { bucket = 'admin_signin', ...limits } = {}) {
  const { limit, windowSeconds } = { ...ADMIN_SIGNIN_LIMIT, ...limits };
  try {
    const { default: sql } = await import('./sql.js');
    let allowed = true;
    for (const subject of subjects) {
      const [row] = await sql`
        select allowed from app_rate_limit_hit(${bucket}, ${subject}, ${windowSeconds}, ${limit})
      `;
      if (row?.allowed === false) allowed = false;
    }
    return allowed;
  } catch (error) {
    console.error('[adminSignin] rate limit check failed — allowing:', error?.message || error);
    return true;
  }
}

// The rate-limit subject for one account: the address, hashed with the server secret. The address is never stored.
export const accountSubject = (email, secret) =>
  `ae:${createHmac('sha256', String(secret ?? '')).update(String(email).trim().toLowerCase()).digest('hex').slice(0, 32)}`;

// ---------------------------------------------------------------------------------------------------------------------
// The middleware.

/**
 * Register right after adminHostGate(). A no-op unless the gate is on and the request is on the admin host.
 *
 * @param {object} deps
 * @param {(email: string, password: string) => Promise<{id: string|number, name?: string, email?: string, image?: string}|null>} deps.verifyCredentials
 *   the password check (the website's credentials sign-in uses the same one). Required.
 * @param {(event: {type: string, authUserId?: string|number, profileId?: number|null}) => Promise<void>|void} [deps.onEvent]
 *   told about sign-in success, failure and no-access (the admin audit log). Never given the email or password.
 * @param {ReturnType<typeof createTotpStore>} [deps.totpStore] the second factor's storage (adminTotp.js).
 */
export function adminConsoleAuth({
  verifyCredentials,
  onEvent = () => {},
  env = process.env,
  getToken = authGetToken,
  encode = authEncode,
  decode = authDecode,
  isTokenRevoked = defaultIsTokenRevoked,
  lookupAdmin = defaultLookupAdmin,
  rateLimit = defaultRateLimit,
  totpStore = createTotpStore(),
  now = () => Date.now(),
  renderQr = (text) => QRCode.toString(text, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }),
} = {}) {
  const report = async (event) => {
    try {
      await onEvent(event);
    } catch (error) {
      console.error('[adminSignin] event hook failed:', error?.message || error);
    }
  };

  // The second factor is on when ADMIN_TOTP_KEY holds a valid key AND migration 0189 is applied. Returns the key, or
  // null (off). Throws on a database error while checking the migration (callers fail closed).
  let warnedNotReady = false;
  async function twoFactorKey() {
    const key = loadTotpKey(env);
    if (!key) {
      if (String(env.ADMIN_TOTP_KEY ?? '').trim() && !warnedNotReady) {
        warnedNotReady = true;
        console.error('[adminSignin] ADMIN_TOTP_KEY is set but is not a 32-byte key: the second factor is OFF');
      }
      return null;
    }
    if (!(await totpStore.ready())) {
      if (!warnedNotReady) {
        warnedNotReady = true;
        console.error('[adminSignin] ADMIN_TOTP_KEY is set but migration 0189 (admin_totp) is not applied: the second factor is OFF');
      }
      return null;
    }
    return key;
  }

  // { state: 'none' } | { state: 'not_admin', ... } | { state: 'admin', mfa, ... } | { state: 'error' }
  // With the second factor on, an admin session that did not pass it (an older session, or a www session copied over)
  // counts as no session at all.
  async function sessionState(c) {
    const secure = isSecure(c, env);
    let payload;
    try {
      payload = await getToken({ req: c.req.raw, secret: env.AUTH_SECRET, secureCookie: secure });
    } catch {
      payload = null;
    }
    const sub = payload?.sub;
    if (sub == null) return { state: 'none' };
    if (!isValidAuthUserId(sub)) return { state: 'none', stale: true };
    try {
      if (typeof payload.iat === 'number' && (await isTokenRevoked(sub, payload.iat))) return { state: 'none', stale: true };
    } catch {
      // revocation lookups fail open everywhere else too
    }
    try {
      const who = await lookupAdmin(sub);
      if (!who?.isAdmin) return { state: 'not_admin', ...who, authUserId: sub };
      // ADMIN_EMAIL_DOMAINS (adminEmailDomain.js): an admin on another email domain is treated as a non-admin.
      if (!adminEmailAllowed(payload.email, env)) return { state: 'not_admin', ...who, isAdmin: false, authUserId: sub };
      if (payload.mfa !== 'totp' && (await twoFactorKey())) return { state: 'none', stale: true };
      return { state: 'admin', ...who };
    } catch (error) {
      console.error('[adminConsoleAuth] admin check failed:', error?.message || error);
      return { state: 'error' };
    }
  }

  const sameOrigin = (c) => {
    const site = c.req.header('sec-fetch-site');
    if (site && site !== 'same-origin') return false;
    const origin = c.req.header('origin');
    if (!origin) return Boolean(site); // a browser posting a form sends at least one of the two
    try {
      return new URL(origin).host.toLowerCase() === String(c.req.header('host') ?? '').trim().toLowerCase();
    } catch {
      return false;
    }
  };

  const csrfCookie = (secure, csrf) =>
    `${csrfCookieName(secure)}=${csrf}; Path=/; Max-Age=3600; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;

  function signInForm(c, { lang, callbackPath, error, status = 200, clearSession = false, clearPending = false }) {
    const secure = isSecure(c, env);
    const csrf = randomBytes(32).toString('hex');
    const html = renderSignInPage({ lang, csrf, callbackPath, error });
    return htmlResponse(html, status, (headers) => {
      headers.append('Set-Cookie', csrfCookie(secure, csrf));
      if (clearPending) headers.append('Set-Cookie', expiredPendingCookie(secure));
      if (clearSession) clearSessionCookies(c, headers);
    });
  }

  // The session cookie is removed only on the admin host: with the gate off this may be someone's www session.
  const onAdminHost = (c) => isAdminHostRequest(c.req.header('host'), env);
  const noAccess = (c, lang) =>
    htmlResponse(renderNoAccessPage({ lang }), 403, (headers) => {
      if (onAdminHost(c)) clearSessionCookies(c, headers);
    });

  // ---- the "password was right, now the code" state: an encrypted Auth.js JWT in its own short-lived cookie --------

  const expiredPendingCookie = (secure) =>
    `${pendingCookieName(secure)}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;

  async function pendingCookie(secure, { user, profileId }) {
    const value = await encode({
      token: { sub: String(user.id), pid: profileId, name: user.name ?? null, email: user.email ?? null, picture: user.image ?? null },
      secret: env.AUTH_SECRET,
      salt: PENDING_SALT,
      maxAge: ADMIN_2FA_PENDING_SECONDS,
    });
    return `${pendingCookieName(secure)}=${value}; Path=/; Max-Age=${ADMIN_2FA_PENDING_SECONDS}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
  }

  async function readPending(c) {
    const secure = isSecure(c, env);
    const raw = readCookie(c, pendingCookieName(secure));
    if (!raw || !env.AUTH_SECRET) return null;
    try {
      const claims = await decode({ token: raw, secret: env.AUTH_SECRET, salt: PENDING_SALT });
      if (!claims?.sub || !isValidAuthUserId(String(claims.sub)) || !Number.isInteger(Number(claims.pid))) return null;
      if (typeof claims.exp === 'number' && claims.exp * 1000 < now()) return null;
      return claims;
    } catch {
      return null;
    }
  }

  async function sessionCookie(secure, user, { mfa }) {
    const { maxAge: appMaxAge } = resolveJwtLifetimes(env);
    const maxAge = Math.min(appMaxAge, ADMIN_SESSION_MAX_AGE_SECONDS);
    const name = sessionCookieName(secure);
    const token = await encode({
      // The claims Auth.js puts in a credentials session (its default jwt callback), so every reader treats it alike,
      // plus `mfa` when the second factor was passed (Auth.js's default jwt callback keeps it on refresh).
      token: {
        sub: String(user.id),
        name: user.name ?? null,
        email: user.email ?? null,
        picture: user.image ?? null,
        ...(mfa ? { mfa } : {}),
      },
      secret: env.AUTH_SECRET,
      salt: name,
      maxAge,
    });
    return `${name}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
  }

  // Signed in: the session cookie, and the sign-in's own cookies removed.
  async function signedIn(c, user, { mfa, profileId, html, callbackPath }) {
    const secure = isSecure(c, env);
    const cookie = await sessionCookie(secure, user, { mfa });
    await report({ type: 'signin_success', authUserId: String(user.id), profileId: profileId ?? null });
    const extra = (headers) => {
      headers.append('Set-Cookie', cookie);
      headers.append('Set-Cookie', `${csrfCookieName(secure)}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`);
      headers.append('Set-Cookie', expiredPendingCookie(secure));
    };
    if (html) return htmlResponse(html, 200, extra);
    return redirect(callbackPath, 303, extra);
  }

  async function qrFor(c, secret, user) {
    const issuer = String(env.ADMIN_TOTP_ISSUER ?? '').trim() || adminHostFromEnv(env) || String(c.req.header('host') ?? 'admin');
    const account = String(user.email ?? user.sub ?? user.id ?? 'admin');
    try {
      return await renderQr(otpauthUri({ secret, account, issuer }));
    } catch (error) {
      console.error('[adminSignin] QR rendering failed:', error?.message || error);
      return '';
    }
  }

  // After a right password with the second factor on: the code page (enrolled) or the enrolment page (not yet).
  async function secondStepPage(c, { lang, callbackPath, user, profileId, key, error, status = 200, setCookie = false }) {
    const secure = isSecure(c, env);
    const csrf = randomBytes(32).toString('hex');
    const row = await totpStore.load(profileId);
    let html;
    if (row?.confirmed) {
      html = renderCodePage({ lang, csrf, callbackPath, error });
    } else {
      // Keep an enrolment that was started but not finished (the app may already hold it); else start one.
      let secret = row ? decryptSecret(row.secretEnc, key) : null;
      if (!secret) {
        secret = generateTotpSecret();
        await totpStore.startEnrolment(profileId, encryptSecret(secret, key));
      }
      html = renderSetupPage({ lang, csrf, callbackPath, error, secret, qrSvg: await qrFor(c, secret, user) });
    }
    const pending = setCookie ? await pendingCookie(secure, { user, profileId }) : null;
    return htmlResponse(html, status, (headers) => {
      headers.append('Set-Cookie', csrfCookie(secure, csrf));
      if (pending) headers.append('Set-Cookie', pending);
    });
  }

  async function getSignIn(c) {
    const lang = pickAdminLang(c.req.raw, c.req.query('lang'));
    const callbackPath = safeAdminCallbackPath(c.req.query('callbackUrl'));
    const session = await sessionState(c);
    if (session.state === 'admin') return redirect(callbackPath, 303);
    const stale = session.state !== 'none' || Boolean(session.stale);
    return signInForm(c, { lang, callbackPath, clearSession: stale && onAdminHost(c) });
  }

  // POST /signin, step "code" or "setup": the password was right a moment ago (pending cookie), now the code.
  async function postSecondStep(c, { form, lang, callbackPath, step }) {
    const again = (error, status) => signInForm(c, { lang, callbackPath, error, status });
    let key;
    try {
      key = await twoFactorKey();
    } catch (error) {
      console.error('[adminSignin] second-factor check failed:', error?.message || error);
      return again('failed', 503);
    }
    if (!key) return again('expired', 401);
    const pending = await readPending(c);
    if (!pending) return signInForm(c, { lang, callbackPath, error: 'expired', status: 401, clearPending: true });
    const profileId = Number(pending.pid);
    const user = { id: pending.sub, name: pending.name ?? null, email: pending.email ?? null, image: pending.picture ?? null };
    const retry = (error, status) => secondStepPage(c, { lang, callbackPath, user, profileId, key, error, status });

    const subjects = [anonymousSender(c.req.raw), `a2:${profileId}`].filter(Boolean);
    if (!(await rateLimit(subjects, { bucket: 'admin_2fa', ...ADMIN_2FA_LIMIT }))) {
      await report({ type: 'signin_rate_limited', authUserId: user.id, profileId });
      return retry('tooMany', 429);
    }

    // The account must still be an admin (a role removed in the meantime ends it here).
    try {
      const who = await lookupAdmin(String(user.id));
      if (!who?.isAdmin) {
        await report({ type: 'no_access', authUserId: String(user.id), profileId: who?.profileId ?? null });
        return noAccess(c, lang);
      }
    } catch (error) {
      console.error('[adminSignin] admin check failed:', error?.message || error);
      return again('failed', 503);
    }

    const input = typeof form.code === 'string' ? form.code.slice(0, 40) : '';
    try {
      const row = await totpStore.load(profileId);
      if (step === 'setup' && !row?.confirmed) {
        const secret = row ? decryptSecret(row.secretEnc, key) : null;
        const matched = secret ? verifyTotp(secret, input, { nowMs: now() }) : null;
        if (matched == null) {
          await report({ type: 'signin_failure' });
          return retry('codeInvalid', 401);
        }
        const codes = generateRecoveryCodes();
        const confirmed = await totpStore.confirm(profileId, matched, codes.map((code) => hashRecoveryCode(code, key)));
        if (!confirmed) return retry('codeInvalid', 401);
        return signedIn(c, user, {
          mfa: 'totp',
          profileId,
          callbackPath,
          html: renderRecoveryCodesPage({ lang, codes, callbackPath }),
        });
      }
      if (!row?.confirmed) return retry('codeInvalid', 401);
      let ok = false;
      if (looksLikeRecoveryCode(input)) {
        ok = await totpStore.useRecoveryCode(profileId, hashRecoveryCode(input, key));
      } else {
        const secret = decryptSecret(row.secretEnc, key);
        const matched = secret ? verifyTotp(secret, input, { nowMs: now(), lastUsedStep: row.lastUsedStep }) : null;
        ok = matched != null && (await totpStore.useStep(profileId, matched));
      }
      if (!ok) {
        await report({ type: 'signin_failure' });
        return retry('codeInvalid', 401);
      }
      return signedIn(c, user, { mfa: 'totp', profileId, callbackPath });
    } catch (error) {
      console.error('[adminSignin] second-factor step failed:', error?.message || error);
      return again('failed', 503);
    }
  }

  async function postSignIn(c) {
    let form = {};
    try {
      form = await c.req.parseBody();
    } catch {
      form = {};
    }
    const lang = pickAdminLang(c.req.raw, typeof form.lang === 'string' ? form.lang : '');
    const callbackPath = safeAdminCallbackPath(form.callbackUrl);
    const again = (error, status) => signInForm(c, { lang, callbackPath, error, status });

    const secure = isSecure(c, env);
    const expected = readCookie(c, csrfCookieName(secure));
    const csrfOk = typeof form.csrf === 'string' && expected.length === 64 && form.csrf === expected;
    if (!csrfOk || !sameOrigin(c)) return again('failed', 403);

    const step = form.step === 'code' || form.step === 'setup' ? form.step : 'password';
    if (step !== 'password') return postSecondStep(c, { form, lang, callbackPath, step });

    const email = typeof form.email === 'string' ? form.email.trim() : '';
    const password = typeof form.password === 'string' ? form.password : '';
    if (!email || !password || email.length > MAX_EMAIL_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
      await report({ type: 'signin_failure' });
      return again('invalid', 401);
    }

    const subjects = [anonymousSender(c.req.raw), accountSubject(email, env.AUTH_SECRET)].filter(Boolean);
    if (!(await rateLimit(subjects))) {
      await report({ type: 'signin_rate_limited' });
      return again('tooMany', 429);
    }

    if (!env.AUTH_SECRET) return again('failed', 503);
    let user;
    try {
      user = await verifyCredentials(email, password);
    } catch (error) {
      console.error('[adminSignin] credential check failed:', error?.message || error);
      return again('failed', 503);
    }
    if (!user?.id || !isValidAuthUserId(String(user.id))) {
      await report({ type: 'signin_failure' });
      return again('invalid', 401);
    }

    let who;
    try {
      who = await lookupAdmin(String(user.id));
    } catch (error) {
      console.error('[adminSignin] admin check failed:', error?.message || error);
      return again('failed', 503);
    }
    // ADMIN_EMAIL_DOMAINS (adminEmailDomain.js): an admin whose sign-in email is on another domain gets "No access".
    if (!who?.isAdmin || !adminEmailAllowed(user.email ?? email, env)) {
      await report({ type: 'no_access', authUserId: String(user.id), profileId: who?.profileId ?? null });
      return noAccess(c, lang);
    }

    let key;
    try {
      key = await twoFactorKey();
    } catch (error) {
      console.error('[adminSignin] second-factor check failed:', error?.message || error);
      return again('failed', 503);
    }
    if (key) {
      if (!Number.isInteger(Number(who.profileId))) return again('failed', 503);
      try {
        return await secondStepPage(c, { lang, callbackPath, user, profileId: Number(who.profileId), key, setCookie: true });
      } catch (error) {
        console.error('[adminSignin] second-factor page failed:', error?.message || error);
        return again('failed', 503);
      }
    }

    return signedIn(c, user, { mfa: null, profileId: who.profileId, callbackPath });
  }

  function postSignOut(c) {
    if (!sameOrigin(c)) return plain(403, 'Forbidden');
    const lang = pickAdminLang(c.req.raw, c.req.query('lang'));
    return redirect(`${ADMIN_SIGNIN_PATH}?lang=${lang}`, 303, (headers) => clearSessionCookies(c, headers));
  }

  // /api/admin/* with the second factor on: an admin session must have passed it. A session from the website's ordinary
  // sign-in (or one from before the switch) gets 401, so a stolen password alone never reaches the admin API.
  async function guardAdminApi(c, next) {
    let key;
    try {
      key = await twoFactorKey();
    } catch (error) {
      console.error('[adminConsoleAuth] second-factor check failed:', error?.message || error);
      return Response.json({ error: 'Service Unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
    // ADMIN_EMAIL_DOMAINS (adminEmailDomain.js): with a domain rule, every /api/admin/* call checks the session's email.
    const domainRule = adminEmailDomains(env).length > 0;
    if (!key && !domainRule) return next();
    const session = await sessionState(c);
    if (session.state === 'error') {
      return Response.json({ error: 'Service Unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
    if (key && session.state === 'none' && session.stale) {
      return Response.json({ error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
    }
    if (domainRule && session.state === 'not_admin') {
      return Response.json({ error: 'Forbidden' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
    }
    // A non-admin (or no session) goes on: the route answers 401/403 itself, exactly as before.
    return next();
  }

  return async (c, next) => {
    const gateOn = Boolean(adminHostFromEnv(env));
    const adminHost = onAdminHost(c);
    // Gate on: only the admin host (the public host 404s the console in adminHostGate, and has no /signin).
    if (gateOn && !adminHost) return next();
    const p = normalizeRequestPath(c.req.path);
    const method = c.req.method;

    if (p === ADMIN_SIGNIN_PATH) {
      if (method === 'GET' || method === 'HEAD') return getSignIn(c);
      if (method === 'POST') return postSignIn(c);
      return plain(404, NOT_FOUND_TEXT);
    }
    if (p === ADMIN_SIGNOUT_PATH) {
      return method === 'POST' ? postSignOut(c) : plain(404, NOT_FOUND_TEXT);
    }
    if (p === '/api/admin' || p.startsWith('/api/admin/')) return guardAdminApi(c, next);

    const kind = consoleResourceKind(c.req.path, { withStatic: adminHost, legacy: !gateOn });
    if (!kind) return next();

    const session = await sessionState(c);
    if (session.state === 'admin') return next();
    if (session.state === 'error') return plain(503, 'Service Unavailable');
    const lang = pickAdminLang(c.req.raw, c.req.query('lang'));
    if (session.state === 'not_admin') {
      if (kind === 'page') return noAccess(c, lang);
      return new Response(NOT_FOUND_TEXT, {
        status: kind === 'data' ? 403 : 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    // No session.
    if (kind === 'page') {
      return redirect(`${ADMIN_SIGNIN_PATH}?callbackUrl=${encodeURIComponent(safeAdminCallbackPath(p))}`, 302, (headers) => {
        if (session.stale && adminHost) clearSessionCookies(c, headers);
      });
    }
    return plain(kind === 'data' ? 401 : 404, kind === 'data' ? 'Unauthorized' : NOT_FOUND_TEXT);
  };
}
