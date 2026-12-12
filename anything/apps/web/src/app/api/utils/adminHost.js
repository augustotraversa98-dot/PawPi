// The admin console runs on its own host (ADMIN_CONSOLE_HOST, e.g. admin-console.pawpi.info), apart from the public
// website. This module is the gate that keeps the two apart.
//
//   ADMIN_CONSOLE_HOST  the bare host (a scheme or path is tolerated and dropped). UNSET = the gate is OFF and the
//                       server behaves exactly as before: that is how the admin routes keep working while the new host is
//                       still being set up, and how to switch back if it misbehaves.
//   ADMIN_CONSOLE_URL   the origin used in links (alert emails). Defaults to https://<ADMIN_CONSOLE_HOST>.
//   ADMIN_LEGACY_REDIRECT_UNTIL  optional YYYY-MM-DD (UTC). Until that day the public host answers a GET of exactly
//                       /admin/moderation (the link in alert emails sent before the move) with a 302 to the admin host's
//                       /moderation, instead of the 404. See legacyRedirectTarget() for why that is safe. Unset = 404.
//
// With the gate on:
//   - the public host answers 404 for every admin route: /admin and /admin/*, /api/admin and /api/admin/*, and the console
//     pages (ADMIN_PAGE_PATHS). Not 403, not a redirect: to a visitor the routes simply do not exist.
//   - the admin host serves ONLY the console: its pages, /api/admin/*, its own sign-in (/signin, /signout), the Auth.js
//     session endpoints, and the static files the pages load. Everything else is a 404. Every response from it is noindex
//     and no-store. Console pages and their static files are served only to a confirmed admin session
//     (adminConsoleAuth.js, registered right after this gate).
//
// The host is the Host header, and only that. X-Forwarded-Host is a header any client can send, so it never decides
// whether a request is on the admin host. Nothing here is the access check: every admin route still requires a session whose
// owner passes app_is_admin(). The gate keeps the console off the public site, out of search results and under its own
// strict CSP, with its own host-only session cookie.

export const ADMIN_PAGE_PATHS = ['/moderation', '/business-requests', '/businesses', '/cockpit', '/overview', '/product', '/users', '/audit-log'];

// Where a request lands on the admin host when it asks for "/".
export const ADMIN_HOME_PATH = '/moderation';

export const ADMIN_ROBOTS_TAG = 'noindex, nofollow, noarchive, nosnippet';
export const ADMIN_ROBOTS_TXT = 'User-agent: *\nDisallow: /\n';
export const NOT_FOUND_TEXT = 'Not Found';

// The admin host has its own sign-in (/signin, /signout: adminConsoleAuth.js, server-rendered, email + password only).
// Of the Auth.js endpoints it keeps only the ones that read or end a session: no providers list, no sign-in or callback
// (so no Google / Apple / Microsoft, no credentials sign-up) and no error page. The website's /account/* pages (business
// sign-in, sign-up, "get the app") do not exist here.
const AUTH_ACTIONS = 'csrf|session|signout';
const ADMIN_HOST_AUTH_PATH = new RegExp(`^/api/auth/(?:${AUTH_ACTIONS})$`);
const ADMIN_HOST_SIGNIN_PAGES = new Set(['/signin', '/signout']);
// Built files the pages load. `/__manifest` is React Router's route-discovery request.
const ADMIN_HOST_STATIC_PREFIXES = ['/assets/', '/fonts/', '/images/'];
const ADMIN_HOST_STATIC_FILES = new Set(['/favicon.png', '/favicon.ico', '/__manifest']);

// "host[:port]", lower case, no scheme/path, no trailing dot. '' when there is nothing usable.
function cleanHost(value) {
  let host = String(value ?? '').trim().toLowerCase();
  if (!host) return '';
  host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').split(/[/?#]/)[0];
  return host.replace(/\.(?=$|:)/, '');
}

export function adminHostFromEnv(env = process.env) {
  return cleanHost(env.ADMIN_CONSOLE_HOST);
}

const isLocalHost = (host) => /^(?:localhost|127\.0\.0\.1|\[::1\]|[^:]+\.localhost)(?::\d+)?$/.test(host);

// The origin of the console, for links in emails; '' while no admin host is configured.
export function adminConsoleUrl(env = process.env) {
  const configured = String(env.ADMIN_CONSOLE_URL ?? '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  const host = adminHostFromEnv(env);
  if (!host) return '';
  return `${isLocalHost(host) ? 'http' : 'https'}://${host}`;
}

// True only when the gate is on AND the request's Host header is the admin host.
export function isAdminHostRequest(hostHeader, env = process.env) {
  const admin = adminHostFromEnv(env);
  if (!admin) return false;
  return cleanHost(hostHeader) === admin;
}

// The path as the router will see it, reduced to one comparable shape: percent-escapes decoded, dot segments resolved,
// repeated slashes collapsed, lower case (the router ignores case), no trailing slash, and without the ".data" suffix
// of React Router's data requests. Only ever used to classify a request, never to build a URL.
export function normalizeRequestPath(rawPath) {
  let path = String(rawPath ?? '');
  for (let i = 0; i < 2; i += 1) {
    try {
      const decoded = decodeURIComponent(path);
      if (decoded === path) break;
      path = decoded;
    } catch {
      break; // malformed escape: judge the text as it is
    }
  }
  const out = [];
  for (const segment of path.toLowerCase().split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') out.pop();
    else out.push(segment);
  }
  const joined = `/${out.join('/')}`;
  return joined.replace(/\.data$/, '') || '/';
}

// Routes that exist only on the admin host. `path` may be raw; it is normalised here.
export function isAdminPath(path) {
  const p = normalizeRequestPath(path);
  return (
    p === '/admin' ||
    p.startsWith('/admin/') ||
    p === '/api/admin' ||
    p.startsWith('/api/admin/') ||
    ADMIN_PAGE_PATHS.includes(p)
  );
}

// Everything the admin host answers. `path` may be raw.
export function isAdminHostAllowedPath(path) {
  const p = normalizeRequestPath(path);
  if (p === '/api/admin' || p.startsWith('/api/admin/')) return true;
  if (ADMIN_PAGE_PATHS.includes(p)) return true;
  if (ADMIN_HOST_AUTH_PATH.test(p)) return true;
  if (ADMIN_HOST_SIGNIN_PAGES.has(p)) return true;
  if (ADMIN_HOST_STATIC_FILES.has(p)) return true;
  return ADMIN_HOST_STATIC_PREFIXES.some((prefix) => p.startsWith(prefix));
}

// The one path whose old link is forwarded, while the redirect window is open.
const LEGACY_MODERATION_PATH = '/admin/moderation';

// The URL a legacy /admin/moderation link is sent to, or null (answer 404 as for any other admin path).
//
// Why this is safe to allow: it forwards one exact path, for GET/HEAD only, to a target built from the ADMIN_CONSOLE_URL /
// ADMIN_CONSOLE_HOST settings alone: nothing from the request (query, headers, Host) reaches the Location, so it cannot be
// steered anywhere (no open redirect). It carries no cookie or data; the admin host does its own sign-in and
// app_is_admin() check. All it tells a stranger is the admin host's name, which is in every alert email anyway and protects
// nothing (the access control is the sign-in). It is off unless ADMIN_LEGACY_REDIRECT_UNTIL names a date still ahead, so it
// expires by itself, and /api/admin/* is never redirected (an API client gets the 404).
export function legacyRedirectTarget({ method, path, env = process.env, now = () => new Date() }) {
  if (method !== 'GET' && method !== 'HEAD') return null;
  if (normalizeRequestPath(path) !== LEGACY_MODERATION_PATH) return null;
  const until = String(env.ADMIN_LEGACY_REDIRECT_UNTIL ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) return null;
  const end = new Date(`${until}T00:00:00Z`);
  if (Number.isNaN(end.getTime()) || end.toISOString().slice(0, 10) !== until) return null;
  if (now().getTime() >= end.getTime()) return null;
  const base = adminConsoleUrl(env);
  return base ? `${base}${ADMIN_HOME_PATH}` : null;
}

// The same fixed bodies the rest of the server uses for an unknown route (apiNotFound.js and probePaths.js).
function notFound(c, path) {
  const p = normalizeRequestPath(path);
  if (p === '/api' || p.startsWith('/api/')) return c.json({ error: 'not_found' }, 404);
  return c.text(NOT_FOUND_TEXT, 404);
}

function markAdminResponse(response) {
  try {
    response.headers.set('X-Robots-Tag', ADMIN_ROBOTS_TAG);
    // Hashed build files keep the caching the static handler gave them; everything else is private to the admin.
    if (!response.headers.has('Cache-Control')) response.headers.set('Cache-Control', 'no-store');
  } catch {
    // an immutable response: leave it as it is rather than fail the request
  }
}

// Hono middleware. Register it right after the security headers and before every route, static file and auth handler.
export function adminHostGate({ env = process.env, now } = {}) {
  return async (c, next) => {
    const admin = adminHostFromEnv(env);
    if (!admin) return next();

    const path = c.req.path;
    const onAdminHost = isAdminHostRequest(c.req.header('host'), env);

    if (!onAdminHost) {
      if (!isAdminPath(path)) return next();
      const target = legacyRedirectTarget({ method: c.req.method, path, env, now });
      return target ? c.redirect(target, 302) : notFound(c, path);
    }

    const p = normalizeRequestPath(path);
    let res;
    if (p === '/') {
      res = c.redirect(ADMIN_HOME_PATH, 302);
    } else if (p === '/robots.txt') {
      res = c.text(ADMIN_ROBOTS_TXT, 200);
    } else if (!isAdminHostAllowedPath(path)) {
      res = notFound(c, path);
    }
    if (res) {
      markAdminResponse(res);
      return res;
    }
    await next();
    markAdminResponse(c.res);
  };
}
