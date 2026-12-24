import { AsyncLocalStorage } from 'node:async_hooks';
import nodeConsole from 'node:console';
import Credentials from '@auth/core/providers/credentials';
import { authHandler, initAuthConfig } from '@hono/auth-js';
import { resolveJwtLifetimes, sessionGuard, REFRESHED_TOKEN_HEADER } from '../src/app/api/utils/sessionGuard.js';
import pg from 'pg';
import { hash, verify } from 'argon2';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { contextStorage, getContext } from 'hono/context-storage';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import { requestId } from 'hono/request-id';
import { createHonoServer } from 'react-router-hono-server/node';
import {
  JSON_BODY_LIMIT_BYTES,
  UPLOAD_BODY_LIMIT_BYTES,
  isJsonBodyRequest,
} from '../src/app/api/utils/bodyLimits.js';
import { hostAwareSecurityHeaders } from '../src/app/api/utils/securityHeaders.js';
import { adminHostGate, isAdminHostRequest } from '../src/app/api/utils/adminHost.js';
import { adminConsoleAuth } from '../src/app/api/utils/adminConsoleAuth.js';
import { recordSignInEvent } from '../src/app/api/utils/adminAudit.js';
import { endSessionOnProviderSignIn, resolveSessionCookieSameSite } from '../src/app/api/utils/sessionCookie.js';
import { originGuard } from '../src/app/api/utils/originGuard.js';
import { apiNotFound } from '../src/app/api/utils/apiNotFound.js';
import { stampSessionExpired } from '../src/app/api/utils/sessionExpiredCode.js';
import { blockProbePaths } from '../src/app/api/utils/probePaths.js';
import { agentDiscovery } from '../src/app/api/utils/agentDiscovery.js';
import { appLinks } from '../src/app/api/utils/appLinks.js';
import { businessSites } from '../src/app/api/utils/businessSites.js';
import { agentDirectory } from '../src/app/api/utils/agentDirectory.js';
import { siteHubs } from '../src/app/api/utils/siteHubs.js';
import { mainSitemap, siteSitemap } from '../src/app/api/utils/siteSitemap.js';
import { sharedRecordHeaders } from '../src/app/api/utils/sharedRecordHeaders.js';
import { rejectPageWrites } from '../src/app/api/utils/pageMethods.js';
import { authThrottle } from '../src/app/api/utils/authThrottle.js';
import { authErrorGuard } from '../src/app/api/utils/authErrorGuard.js';
import { validatePassword } from '../src/app/api/utils/passwordStrength.js';
import { pgPoolSsl } from '../src/app/api/utils/dbSsl.js';
import { probeGuard } from '../src/app/api/utils/probeGuard.js';
import { errorScrub } from '../src/app/api/utils/errorScrub.js';
import { serializeError } from 'serialize-error';
import { metrics } from '@opentelemetry/api';
import NeonAdapter from './adapter';
import { getHTMLForErrorPage } from './get-html-for-error-page';
import { isAuthAction } from './is-auth-action';
import { API_BASENAME, api } from './route-builder';
// Env-gated social sign-in providers for the REAL auth handler. googleProvider is the standard
// web OAuth Google provider (opened from mobile in the system browser); appleNativeProvider is a
// Credentials-style provider whose authorize() verifies a NATIVE Sign in with Apple identity
// token. Both return [] when their env keys are absent, so with no keys the providers array is
// byte-for-byte unchanged and email/password login is untouched. See oauthProviders.js.
import {
  googleProvider,
  appleNativeProvider,
  appleBusinessWebProvider,
  microsoftProvider,
} from '../src/app/api/utils/oauthProviders.js';
// Server metrics (docs/observability/OPERATIONS.md section 3.1 "Server metrics"). All no-ops without an OTel SDK and
// all wrapped so they can never throw into a request.
import { recordHttpRequest } from '../src/lib/telemetry/httpMetrics.js';
import { startProcessMetrics } from '../src/lib/telemetry/process.js';
import { startDeepHealthSelfProbe } from '../src/lib/telemetry/healthDeep.js';
import { observeAuthorize } from '../src/lib/telemetry/business.js';
import { instrumentAuthAdapter } from '../src/lib/telemetry/authMetrics.js';
// Step E: structured access logs -> Loki (job="pawpi-web") and the deploy annotation. Both are no-ops without their env,
// never throw and never touch the request/response.
import { logHttpRequest } from '../src/lib/telemetry/serverLogs.js';
import { scheduleDeployAnnotation } from '../src/lib/telemetry/deployAnnotation.js';

const { Pool } = pg;

const als = new AsyncLocalStorage<{ requestId: string }>();

for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
  const original = nodeConsole[method].bind(console);

  console[method] = (...args: unknown[]) => {
    const requestId = als.getStore()?.requestId;
    if (requestId) {
      original(`[traceId:${requestId}]`, ...args);
    } else {
      original(...args);
    }
  };
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: pgPoolSsl(), // src/app/api/utils/dbSsl.js
});
// instrumentAuthAdapter only COUNTS Google sign-ins around the real adapter (same args/results/errors).
const adapter = instrumentAuthAdapter(NeonAdapter(pool));

// The email + password check, shared by the website's credentials sign-in and the admin console's own sign-in
// (adminConsoleAuth.js). Returns the auth user or null; never says which part was wrong. When there is no such account (or
// it has no password) a dummy hash is still verified, so the answer takes about as long as for a wrong password.
let timingEqualizerHash: Promise<string> | null = null;
// Longest email / password the credentials endpoints accept. Anything longer is not a real sign-in, and an unbounded
// password would make every argon2 check as slow as the attacker likes.
const MAX_EMAIL_LENGTH = 320;
const MAX_PASSWORD_LENGTH = 1024;
async function verifyEmailPassword(email: unknown, password: unknown) {
  if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
    return null;
  }
  if (email.length > MAX_EMAIL_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    return null;
  }
  const user = await adapter.getUserByEmail(email);
  const accountPassword = user?.accounts.find((account) => account.provider === 'credentials')?.password;
  if (!user || !accountPassword) {
    timingEqualizerHash ??= hash(`pawpi-timing-equalizer-${Math.random()}`);
    await verify(await timingEqualizerHash, password).catch(() => false);
    return null;
  }
  if (!(await verify(accountPassword, password))) return null;
  // A moderation ban (0065 app_ban_user) was always meant to eject the account — the original
  // plan's own note ("Sign-in block enforced in T5/auth") — but nothing ever implemented it: the
  // password still worked, so a banned user could sign straight back in for a fresh, unrevoked
  // token right after their existing session was killed. Fail open on a DB hiccup (never lock out
  // a real sign-in over a transient error); a banned user stays banned on the next attempt either way.
  try {
    const { rows } = await pool.query(
      'select banned_at is not null as banned from user_profiles where auth_user_id = $1 limit 1',
      [user.id],
    );
    if (rows[0]?.banned) return null;
  } catch {}
  return user;
}

const app = new Hono();

const _meter = metrics.getMeter('pawpi-http');
const _httpDuration = _meter.createHistogram('http.server.request.duration', {
  description: 'Duration of inbound HTTP requests',
  unit: 's',
  advice: {
    explicitBucketBoundaries: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  },
});

app.use('*', requestId());

app.use('*', (c, next) => {
  const requestId = c.get('requestId');
  return als.run({ requestId }, () => next());
});

startProcessMetrics();
// Keeps pawpi_health_deep_ok current (select 1 every minute) so the P1 "database unreachable" alert is never blind.
startDeepHealthSelfProbe();
try {
  // One Grafana "deploy" annotation per server start (needs RAILWAY_GIT_COMMIT_SHA + GRAFANA_URL + token). Timer is unref'd, not awaited.
  scheduleDeployAnnotation();
} catch {}

app.use('*', async (c, next) => {
  const start = Date.now();
  try {
    await next();
  } finally {
    try {
      _httpDuration.record((Date.now() - start) / 1000, {
        http_request_method: c.req.method,
        http_route: c.req.routePath || 'unmatched',
        http_response_status_code: String(c.res?.status ?? 0),
      });
    } catch {}
    // pawpi_http_requests_total / pawpi_http_request_duration_seconds (contract names). The route label is
    // the matched route TEMPLATE, bucketed for non-API/unmatched paths — never a raw URL. Keep the
    // http.server.request.duration record above: live alert rules depend on it until they are re-pointed.
    recordHttpRequest({
      method: c.req.method,
      path: c.req.path,
      matchedRoutes: c.req.matchedRoutes,
      status: c.res?.status ?? 0,
      seconds: (Date.now() - start) / 1000,
    });
    // One structured access-log line (route template, status, request_id, duration_ms; never path/query/body/headers).
    try {
      logHttpRequest({
        method: c.req.method,
        path: c.req.path,
        matchedRoutes: c.req.matchedRoutes,
        status: c.res?.status ?? 0,
        durationMs: Date.now() - start,
        requestId: c.get('requestId'),
      });
    } catch {}
  }
});

app.use(contextStorage());

// AUDIT A-28 — baseline security headers (HSTS, X-Frame-Options, nosniff,
// Referrer-Policy, CSP) on every response. CORS is configured separately below.
// Must stay after contextStorage(): inline scripts read the CSP nonce through it.
app.use('*', hostAwareSecurityHeaders({ dev: import.meta.env.DEV }));

// Error-probing defences for /api (after the security headers, so their answers carry them; before every route):
// probeGuard counts the failing answers (4xx/5xx) each sender gets, alerts admins on a burst and blocks a sender that
// keeps going with a growing 429 (src/app/api/utils/probeGuard.js); errorScrub guarantees no /api error answer carries
// database, driver or stack-trace text, logging the original server-side only (src/app/api/utils/errorScrub.js).
app.use('/api/*', probeGuard());
app.use('/api/*', errorScrub());

// The admin console lives on its own host (ADMIN_CONSOLE_HOST): the public host answers 404 for every admin route and the
// admin host serves nothing else (src/app/api/utils/adminHost.js). A no-op while ADMIN_CONSOLE_HOST is unset. Right after
// the security headers so its 404s and redirects carry them, and before every route, static file and auth handler.
app.use('*', adminHostGate());
// On the admin host: the console's own sign-in (/signin, /signout) and the server-side check that serves the console's
// pages, data requests and built files only to a confirmed admin session (src/app/api/utils/adminConsoleAuth.js). A no-op
// on every other host and while ADMIN_CONSOLE_HOST is unset.
// Every attempt (success, failure, rate-limited, no access) is written to the admin audit log (0166), with no email.
app.use('*', adminConsoleAuth({ verifyCredentials: verifyEmailPassword, onEvent: (event) => recordSignInEvent(event) }));

// Scanner probes (/.env, /Dockerfile, /docker-compose.yml, /core/.env, /wp-*, *.php, *.sql, *.bak, trailing ~)
// get a plain 404 here instead of falling through to the React Router catch-all (HTTP 200 + app HTML). Runs
// after the metrics middleware above (still counted) and before auth/static/SPA handlers. /api/* and
// /.well-known/* are never touched. See src/app/api/utils/probePaths.js.
app.use('*', blockProbePaths());

// Agent discovery on the public website: Link headers, text/markdown versions of the public pages and the
// /.well-known catalog documents. GET/HEAD on those exact paths only; /api/* is never touched. Must stay
// ahead of the static-file and React Router handlers. See src/app/api/utils/agentDiscovery.js.
app.use('*', agentDiscovery());
// Android App Links for the Google sign-in hand-back: /.well-known/assetlinks.json (only once ANDROID_APP_CERT_SHA256 is
// set) and the /app/auth-callback fallback page. GET/HEAD on those exact paths only. See src/app/api/utils/appLinks.js.
app.use('*', appLinks());

// PawPi Sites: each business's server-rendered website at /sitio/<slug> (+ index.md, llms.txt). GET/HEAD on those
// paths only; anything that is not a live site falls through. See src/app/api/utils/businessSites.js.
app.use('*', businessSites());
// The public, read-only business directory for AI agents: /sitios.json, /openapi.json and the MCP server at /mcp.
// Those exact paths only. See src/app/api/utils/agentDirectory.js.
app.use('*', agentDirectory());
// PawPi Sites directory pages /sitios and /sitios/<tipo> (+ .md). See src/app/api/utils/siteHubs.js.
app.use('*', siteHubs());
// The main sitemap (/sitemap.xml, with a UTF-8 charset) and the sitemap of the live business sites
// (/sitemap-sitios.xml), both named in public/robots.txt. See
// src/app/api/utils/siteSitemap.js.
app.use('*', mainSitemap());
app.use('*', siteSitemap());

// The shared record page (a pet owner's record link) is never cached or indexed. See
// src/app/api/utils/sharedRecordHeaders.js.
app.use('*', sharedRecordHeaders());

// A POST/PUT/PATCH/DELETE to a website page (bots posting to "/") gets a quiet 405 here instead of reaching React Router,
// which has no page actions and logs each one as an error. /api/* is never touched. Must stay after every middleware above
// that answers a non-GET request itself (admin /signin, /mcp). See src/app/api/utils/pageMethods.js.
app.use('*', rejectPageWrites());

app.onError((err, c) => {
  // Always log the full error server-side (the console override above tags it
  // with the request's traceId). Never ship stack traces / DB internals / server
  // file paths to the client in production — found leaking on every unhandled
  // error (e.g. a Postgres constraint violation) via serializeError(err) below.
  console.error('[onError]', err);

  if (process.env.NODE_ENV !== 'production') {
    if (c.req.method !== 'GET') {
      return c.json(
        {
          error: 'An error occurred in your app',
          details: serializeError(err),
        },
        500
      );
    }
    // Dev-only sandbox preview page (postMessage handshake for an iframe-embedded
    // preview) — never appropriate in production, and was hardcoded to HTTP 200
    // even for genuine errors, which hid real failures from any status-based
    // monitoring. Real status code even in dev, since 200-for-an-error is never
    // correct regardless of environment.
    return c.html(getHTMLForErrorPage(err), 500);
  }

  return c.json({ error: 'Internal server error' }, 500);
});

if (process.env.CORS_ORIGINS) {
  app.use(
    '/*',
    cors({
      origin: process.env.CORS_ORIGINS.split(',').map((origin) => origin.trim()),
      // A browser client can only read the refreshed token if the header is exposed.
      exposeHeaders: [REFRESHED_TOKEN_HEADER],
    })
  );
}
// Requests that change data on /api are accepted from this site, CORS_ORIGINS and callers that are not web pages
// (src/app/api/utils/originGuard.js). After cors(), which answers preflights; before the session guard and the routes.
app.use('/api/*', originGuard());
// How big a write may be, by what it is sending (src/app/api/utils/bodyLimits.js).
//
// Uploads: was 4.5mb to match a Vercel constraint that no longer applies on
// Railway. Too small for real camera photos and outright blocks the
// daily-video-moments feature; 50mb matches Supabase Storage's default
// per-file limit. A rejected request over the limit also resets the
// connection mid-upload (Hono aborts before draining the body) rather
// than failing cleanly, which surfaces to native fetch as a generic
// "Network request failed" instead of the intended 413 — raising the
// cap keeps real uploads well clear of that edge case.
//
// JSON: 1mb. A handler parses its body before it checks the session, so an
// unauthenticated 50mb JSON document would block the single event loop inside
// JSON.parse. No JSON write in the product comes near 1mb.
const overBodyLimit = (c: Context) => c.json({ error: 'Body size limit exceeded' }, 413);
const uploadBodyLimit = bodyLimit({ maxSize: UPLOAD_BODY_LIMIT_BYTES, onError: overBodyLimit });
const jsonBodyLimit = bodyLimit({ maxSize: JSON_BODY_LIMIT_BYTES, onError: overBodyLimit });
for (const method of ['post', 'put', 'patch'] as const) {
  app[method]('*', (c, next) =>
    isJsonBodyRequest(c.req.header('content-type')) ? jsonBodyLimit(c, next) : uploadBodyLimit(c, next)
  );
}

if (process.env.AUTH_SECRET) {
  app.use(
    '*',
    initAuthConfig((c) => ({
      secret: c.env.AUTH_SECRET,
      // The database adapter MUST be on the handler config. Without it @auth/core's
      // handleLoginOrRegister takes its "no adapter" branch for OAuth: it creates NO
      // auth_users/auth_accounts rows and mints the session with sub = a random UUID
      // (crypto.randomUUID()), which every integer-keyed query then rejects (22P02) —
      // "Continue with Google" signed in, then every /api/* call 500'd. Credentials and
      // Apple-native were unaffected (they pass the adapter / look users up themselves).
      // Credentials sign-in never touches the adapter under the JWT strategy, so email/
      // password is unchanged.
      adapter,
      // Auth routes are mounted at /api/auth (see app.use('/api/auth/*') below),
      // so basePath is always /api/auth. Pin it explicitly instead of letting
      // @auth/core derive it from new URL(AUTH_URL).pathname: off-platform,
      // AUTH_URL is a bare origin (http://localhost:4000) whose pathname is '/',
      // which makes the action parser read '/api/auth/csrf' as a 3-segment path
      // and throw UnknownAction. (On the Anything platform AUTH_URL carried the
      // /api/auth path, masking this.)
      basePath: '/api/auth',
      // Derive the auth origin from the incoming request host instead of a fixed
      // AUTH_URL. AUTH_URL is intentionally unset off-platform: with it set,
      // @hono/auth-js's reqWithEnvUrl rewrites every request's origin to AUTH_URL,
      // so a device authenticating against the LAN host (192.168.x.x:4000) got a
      // post-login redirect to http://localhost:4000/... — unreachable on the
      // phone (iOS -1004). With AUTH_URL unset, the origin follows the request's
      // host/x-forwarded-host header (the WebView sends the LAN host), so the
      // redirect lands back on the same origin the WebView can reach and the
      // ${baseURL}/api/auth/token interception matches. trustHost must be pinned
      // explicitly: setEnvDefaults only auto-enables it when AUTH_URL (or
      // VERCEL/CF_PAGES/non-prod NODE_ENV) is present, which it no longer is.
      // Keeping basePath pinned (not AUTH_URL) is also what clears the
      // env-url-basepath-redundant warning, which only fires when both are set.
      trustHost: true,
      pages: {
        signIn: '/account/signin',
        signOut: '/account/logout',
        // Without this, @auth/core's AuthError path (InvalidProvider, UnknownAction, and any
        // other error type it doesn't consider client-safe -- bots/scanners hitting /api/auth/*
        // with a bad action or disabled provider) redirects to its OWN built-in error page at
        // /api/auth/error, which answers HTTP 500 by design for that case (lib/pages/error.js:
        // the "Configuration" entry is `status: 500`). authErrorGuard only catches a *thrown*
        // AuthError; this redirect+200-rendered-page path throws nothing, so nothing was ever
        // caught -- this is why /api/auth/error kept showing up as 500s in production health
        // digests (Grafana P1-Http5xxRate / HighServerErrorRate, issues #1380/#1381) even with
        // the guard in place. Point it at our own sign-in page instead: it already reads
        // ?error= (see the render.signin() redirect above) and falls back to a generic message
        // for any code it doesn't recognize, so this never 500s.
        error: '/account/signin',
      },
      // NOTE: do NOT set `skipCSRFCheck` off-platform. The Anything platform
      // served /api/auth/csrf at its edge, so the client always got a token even
      // with CSRF "skipped". Off-platform we rely on @auth/core directly, which
      // returns 404 for /api/auth/csrf when skipCSRFCheck is set — and the auth
      // client (getCsrfToken -> signIn) treats that token as mandatory, so every
      // sign-in/sign-up aborts with "Unexpected end of JSON input". Leaving CSRF
      // enabled makes /csrf return a real token; validation works same-origin
      // (web localhost) and on device given the protocol-aware cookies below.
      session: {
        strategy: 'jwt',
        // Lifetime of the session JWT (jwt.maxAge defaults to this). AUTH_JWT_MAX_AGE_SECONDS,
        // default 30 days: A-05 shortened it to 7 days with no refresh, which signed every user
        // out a week after sign-in. Leaked tokens are bounded by the revocation check (A-05)
        // and by the rolling refresh keeping an ACTIVE session short-lived-in-effect.
        maxAge: resolveJwtLifetimes().maxAge,
      },
      callbacks: {
        session({ session, token }) {
          if (token.sub) {
            session.user.id = token.sub;
          }
          // (AUDIT A-05) Surface the JWT issued-at so the revocation guard can
          // compare it against auth_users.token_invalidated_at.
          if (typeof token.iat === 'number') {
            (session as unknown as { iat?: number }).iat = token.iat;
          }
          return session;
        },
      },
      // Cookie security must follow the deployment protocol. On the Anything
      // platform AUTH_URL was https, so Secure + SameSite=None was correct (and
      // needed for the cross-site mobile WebView). Off-platform we serve plain
      // http (AUTH_URL=http://localhost:4000, and the device WebView hits a LAN
      // http origin) — a hardcoded Secure cookie is silently dropped by the
      // browser/WebView on any non-localhost http origin, so no session sticks.
      // Derive the flags from the protocol: https keeps the platform behaviour,
      // http uses non-Secure + Lax (fine for the first-party local/LAN flow).
      // AUTH_URL alone isn't enough off-platform: it's intentionally unset both
      // for local/LAN http AND for the real https Railway deploy (trustHost —
      // see comment above), so checking only AUTH_URL left Railway's genuinely
      // https traffic with non-Secure cookies. @auth/core's default cookie
      // names still carry the __Host-/__Secure- prefixes, which browsers and
      // WKWebView silently reject unless Secure is actually set — breaking
      // CSRF validation and login entirely. Fall back to the TLS-terminating
      // proxy's forwarded-proto header (Railway, like other PaaS, sets this).
      cookies: (() => {
        const useSecure =
          (c.env.AUTH_URL ?? '').startsWith('https') ||
          c.req.header('x-forwarded-proto') === 'https';
        // The admin console host never needs a cross-site cookie (no mobile WebView): its cookies are always Lax. None of
        // these cookies sets a Domain, so each host keeps its own: signing in on the admin host puts no cookie on www.
        const onAdminHost = isAdminHostRequest(c.req.header('host'));
        const options = {
          secure: useSecure,
          sameSite: useSecure && !onAdminHost ? ('none' as const) : ('lax' as const),
        };
        return {
          csrfToken: { options },
          // Opt-in SameSite=Lax for the session cookie only (AUTH_COOKIE_SAMESITE=lax): see sessionCookie.js.
          sessionToken: {
            // process.env, not c.env: under the Node server c.env holds the request bindings, not the environment.
            options: {
              ...options,
              sameSite: resolveSessionCookieSameSite({ useSecure, adminHost: onAdminHost, env: process.env }),
            },
          },
          callbackUrl: { options },
        };
      })(),
      providers: [
        // Real, env-gated social sign-in. These were the missing wiring: the env-gated
        // socialProviders() lived only in src/auth.js (the session-reader), never in THIS
        // handler that actually serves /api/auth/*, so Google/Apple never registered as OAuth
        // endpoints even with all keys set. Adding them here makes GET /api/auth/providers list
        // "google" + "apple-native". Both are [] without their keys → additive, never lock
        // anyone out, email/password unchanged. "apple-native" is the app's provider (audience = the
        // bundle id AUTH_APPLE_ID); the website's Apple provider needs its own Services ID
        // (AUTH_APPLE_WEB_ID) and Microsoft its own keys, both [] until those are set. The adapter is the same NeonAdapter the rest of auth uses, so an OAuth
        // user's auth_users/auth_accounts rows are created in one place and the user_profiles row
        // is still created lazily on the first authenticated API call.
        ...googleProvider(process.env),
        ...appleNativeProvider({ env: process.env, adapter }),
        ...appleBusinessWebProvider(process.env),
        ...microsoftProvider(process.env),
        // Dev-only provider for simulated social sign-in (Google, Facebook, etc.)
        // Creates or finds a user by email without requiring a password.
        ...(process.env.NEXT_PUBLIC_CREATE_ENV === 'DEVELOPMENT'
          ? [
              Credentials({
                id: 'dev-social',
                name: 'Development Social Sign-in',
                credentials: {
                  email: { label: 'Email', type: 'email' },
                  name: { label: 'Name', type: 'text' },
                  provider: { label: 'Provider', type: 'text' },
                },
                authorize: async (credentials) => {
                  const { email, name, provider } = credentials;
                  if (!email || typeof email !== 'string') return null;

                  const existing = await adapter.getUserByEmail(email);
                  if (existing) return existing;

                  const allowedProviders = new Set(['google', 'facebook', 'twitter', 'apple']);
                  const providerName =
                    typeof provider === 'string' && allowedProviders.has(provider.toLowerCase())
                      ? provider.toLowerCase()
                      : 'google';
                  const newUser = await adapter.createUser({
                    emailVerified: null,
                    email,
                    name:
                      typeof name === 'string' && name.length > 0
                        ? name
                        : undefined,
                  });
                  await adapter.linkAccount({
                    type: 'oauth',
                    userId: newUser.id,
                    provider: providerName,
                    providerAccountId: `dev-${newUser.id}`,
                  });
                  return newUser;
                },
              }),
            ]
          : []),
        Credentials({
          id: 'credentials-signin',
          name: 'Credentials Sign in',
          credentials: {
            email: {
              label: 'Email',
              type: 'email',
            },
            password: {
              label: 'Password',
              type: 'password',
            },
          },
          authorize: observeAuthorize('signin', 'credentials', async (credentials: Partial<Record<string, unknown>>) =>
            verifyEmailPassword(credentials.email, credentials.password)
          ),
        }),
        Credentials({
          id: 'credentials-signup',
          name: 'Credentials Sign up',
          credentials: {
            email: {
              label: 'Email',
              type: 'email',
            },
            password: {
              label: 'Password',
              type: 'password',
            },
            name: { label: 'Name', type: 'text' },
            image: { label: 'Image', type: 'text', required: false },
          },
          authorize: observeAuthorize('signup', 'credentials', async (credentials: Partial<Record<string, unknown>>) => {
            const { email, password, name, image } = credentials;
            if (!email || !password) {
              return null;
            }
            if (typeof email !== 'string' || typeof password !== 'string') {
              return null;
            }
            // Same limits and strength rule as the sign-up page (the page checks first; this is for direct API calls).
            if (
              email.length > MAX_EMAIL_LENGTH ||
              password.length > MAX_PASSWORD_LENGTH ||
              !email.includes('@') ||
              !validatePassword(password).valid
            ) {
              return null;
            }

            // logic to verify if user exists
            const user = await adapter.getUserByEmail(email);
            if (!user) {
              const newUser = await adapter.createUser({
                emailVerified: null,
                email,
                name: typeof name === 'string' && name.length > 0 ? name : undefined,
                image: typeof image === 'string' && image.length > 0 ? image : undefined,
              });
              await adapter.linkAccount({
                extraData: {
                  password: await hash(password),
                },
                type: 'credentials',
                userId: newUser.id,
                providerAccountId: newUser.id,
                provider: 'credentials',
              });
              return newUser;
            }
            return null;
          }),
        }),
      ],
    }))
  );
}
// Starting a Google / Apple / Microsoft sign-in ends whatever session the browser holds (see sessionCookie.js).
app.use('/api/auth/signin/*', endSessionOnProviderSignIn());
// Email + password sign-in / sign-up: per-sender and per-account attempt limits with growing windows, checked before
// the password is (src/app/api/utils/authThrottle.js). Must stay ahead of the auth handler below.
app.use('/api/auth/callback/*', authThrottle());
app.use('/api/auth/*', async (c, next) => {
  if (isAuthAction(c.req.path)) {
    // See authErrorGuard.js: some @auth/core error paths throw instead of redirecting to the
    // error page, which otherwise reaches app.onError below and turns a client-caused auth
    // hiccup into the top 5xx route in production health digests.
    return authErrorGuard(authHandler())(c, next);
  }
  return next();
});

// Stamp the machine code `session_expired` on every real session 401 (see sessionExpiredCode.js).
// Registered BEFORE the revocation guard below so it also wraps that guard's own 401s.
app.use('/api/*', stampSessionExpired());

// (AUDIT A-05) Server-side JWT revocation guard + rolling refresh (src/app/api/utils/sessionGuard.js).
// For every authenticated /api/* request (never the auth endpoints themselves), if the caller's JWT was
// issued before their auth_users.token_invalidated_at cutoff, reject it. That cutoff is bumped on password
// reset / sign-out-everywhere / account deletion, so a leaked or replayed token dies the moment one of those
// happens instead of living out the JWT lifetime. Unauthenticated requests and any error fail OPEN (the
// per-route auth still gates them) so a DB blip can never lock everyone out. After a successful response the
// same guard hands a Bearer client a freshly minted token (X-Pawpi-Refreshed-Token) once its token is older
// than AUTH_JWT_REFRESH_AFTER_SECONDS, so an active user is never signed out by the lifetime.
// Registered after stampSessionExpired so that wrapper also stamps this guard's own 401s.
app.use('/api/*', sessionGuard());

app.route(API_BASENAME, api);

// Unknown /api/* paths answer a JSON 404, not the SPA's HTML 200. Must stay AFTER the real routes above (first
// match wins). The '/api/*' pattern is a wildcard, so the telemetry route label for these stays 'unmatched'.
app.all('/api/*', apiNotFound);

const serverPromise = createHonoServer({
  app,
  defaultLogger: false,
  // Production listen config (ignored in dev, where Vite owns the server).
  // The host injects PORT; hostname 0.0.0.0 so the container's mapped port is
  // reachable. No URL here — Auth.js origin stays request-derived (trustHost).
  port: Number(process.env.PORT) || 4000,
  hostname: '0.0.0.0',
});

// Dev needs the resolved Hono app as the default export (Vite mounts it as
// middleware). In production the export is unused — createHonoServer calls
// serve() itself — and a top-level await here deadlocks: this entry chunk
// would suspend while dynamic-importing server-build.js, which statically
// imports back into this chunk for shared app modules (ESM TLA cycle).
export default (import.meta.env.DEV ? await serverPromise : serverPromise);
