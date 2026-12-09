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
import { getToken as authGetToken, encode as authEncode } from '@auth/core/jwt';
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

export const ADMIN_SIGNIN_PATH = '/signin';
export const ADMIN_SIGNOUT_PATH = '/signout';

// The longest an admin-host session lasts, whatever AUTH_JWT_MAX_AGE_SECONDS says for the app.
export const ADMIN_SESSION_MAX_AGE_SECONDS = 12 * 60 * 60;

// Sign-in attempts: per sender address and per account (the address of the account is hashed with the server secret,
// never stored). Generous for a person, useless for guessing.
export const ADMIN_SIGNIN_LIMIT = { limit: 10, windowSeconds: 15 * 60 };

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

// ---------------------------------------------------------------------------------------------------------------------
// Cookies

const isSecure = (c, env) =>
  Boolean(String(env.AUTH_URL ?? '').startsWith('https') || c.req.header('x-forwarded-proto') === 'https');

const sessionCookieName = (secure) => (secure ? '__Secure-authjs.session-token' : 'authjs.session-token');
const csrfCookieName = (secure) => (secure ? '__Host-pawpi-admin-signin' : 'pawpi-admin-signin');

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
async function defaultRateLimit(subjects) {
  try {
    const { default: sql } = await import('./sql.js');
    let allowed = true;
    for (const subject of subjects) {
      const [row] = await sql`
        select allowed from app_rate_limit_hit(
          'admin_signin', ${subject}, ${ADMIN_SIGNIN_LIMIT.windowSeconds}, ${ADMIN_SIGNIN_LIMIT.limit}
        )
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
 */
export function adminConsoleAuth({
  verifyCredentials,
  onEvent = () => {},
  env = process.env,
  getToken = authGetToken,
  encode = authEncode,
  isTokenRevoked = defaultIsTokenRevoked,
  lookupAdmin = defaultLookupAdmin,
  rateLimit = defaultRateLimit,
} = {}) {
  const report = async (event) => {
    try {
      await onEvent(event);
    } catch (error) {
      console.error('[adminSignin] event hook failed:', error?.message || error);
    }
  };

  // { state: 'none' } | { state: 'not_admin', ... } | { state: 'admin', ... } | { state: 'error' }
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
      return who?.isAdmin ? { state: 'admin', ...who } : { state: 'not_admin', ...who, authUserId: sub };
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

  function signInForm(c, { lang, callbackPath, error, status = 200, clearSession = false }) {
    const secure = isSecure(c, env);
    const csrf = randomBytes(32).toString('hex');
    const html = renderSignInPage({ lang, csrf, callbackPath, error });
    return htmlResponse(html, status, (headers) => {
      headers.append(
        'Set-Cookie',
        `${csrfCookieName(secure)}=${csrf}; Path=/; Max-Age=3600; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`,
      );
      if (clearSession) clearSessionCookies(c, headers);
    });
  }

  // The session cookie is removed only on the admin host: with the gate off this may be someone's www session.
  const onAdminHost = (c) => isAdminHostRequest(c.req.header('host'), env);
  const noAccess = (c, lang) =>
    htmlResponse(renderNoAccessPage({ lang }), 403, (headers) => {
      if (onAdminHost(c)) clearSessionCookies(c, headers);
    });

  async function getSignIn(c) {
    const lang = pickAdminLang(c.req.raw, c.req.query('lang'));
    const callbackPath = safeAdminCallbackPath(c.req.query('callbackUrl'));
    const session = await sessionState(c);
    if (session.state === 'admin') return redirect(callbackPath, 303);
    const stale = session.state !== 'none' || Boolean(session.stale);
    return signInForm(c, { lang, callbackPath, clearSession: stale && onAdminHost(c) });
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
    if (!who?.isAdmin) {
      await report({ type: 'no_access', authUserId: String(user.id), profileId: who?.profileId ?? null });
      return noAccess(c, lang);
    }

    const { maxAge: appMaxAge } = resolveJwtLifetimes(env);
    const maxAge = Math.min(appMaxAge, ADMIN_SESSION_MAX_AGE_SECONDS);
    const name = sessionCookieName(secure);
    const token = await encode({
      // The claims Auth.js puts in a credentials session (its default jwt callback), so every reader treats it alike.
      token: { sub: String(user.id), name: user.name ?? null, email: user.email ?? null, picture: user.image ?? null },
      secret: env.AUTH_SECRET,
      salt: name,
      maxAge,
    });
    await report({ type: 'signin_success', authUserId: String(user.id), profileId: who.profileId ?? null });
    return redirect(callbackPath, 303, (headers) => {
      headers.append(
        'Set-Cookie',
        `${name}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`,
      );
      headers.append('Set-Cookie', `${csrfCookieName(secure)}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`);
    });
  }

  function postSignOut(c) {
    if (!sameOrigin(c)) return plain(403, 'Forbidden');
    const lang = pickAdminLang(c.req.raw, c.req.query('lang'));
    return redirect(`${ADMIN_SIGNIN_PATH}?lang=${lang}`, 303, (headers) => clearSessionCookies(c, headers));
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
