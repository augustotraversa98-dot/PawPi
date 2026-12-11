import * as SecureStore from 'expo-secure-store';
import { fetch as expoFetch } from 'expo/fetch';
import { authKey, secureStoreOptions } from '@/utils/auth/secureStore';
import { loadCachedAuth } from '@/utils/auth/tokenCache';
import { expireSession, __resetSessionExpiryForTests as resetExpiry } from '@/utils/auth/sessionExpiry';
import { hasSessionExpiredHeader, isSessionDead, markBearerSent, trackAuthDiag } from '@/utils/auth/sessionHealth';
import { isLaunchGateOpen } from '@/utils/auth/sessionLaunchGate';

const originalFetch = fetch;

// React Native's built-in fetch, captured before polyfills.ts overrides global.fetch with the
// wrapper below. Unlike expo/fetch (the wrapper's default impl), this is backed by the platform's
// native networking (NSURLSession / OkHttp) and its SHARED COOKIE JAR — so cookies set by one
// call are sent on the next. The native "Sign in with Apple" exchange needs that: it GETs the
// @auth/core CSRF token (which sets a cookie), POSTs the credentials callback with it, then reads
// the freshly-set session cookie back via /api/auth/token. Use this ONLY for that cookie-coupled
// auth handshake; everything else must go through the wrapped global fetch.
export const nativeFetch = originalFetch;

const getURLFromArgs = (...args: Parameters<typeof fetch>) => {
  const [urlArg] = args;
  let url: string | null;
  if (typeof urlArg === 'string') {
    url = urlArg;
  } else if (typeof urlArg === 'object' && urlArg !== null) {
    url = urlArg.url;
  } else {
    url = null;
  }
  return url;
};

const isFileURL = (url: string) => {
  // blob: included so picked-file reads (URL.createObjectURL on web) use the
  // browser's native fetch — expo/fetch can't read blob: URLs and fails with
  // "Failed to fetch", which broke web photo uploads (useUpload reads asset.uri).
  return url.startsWith('file://') || url.startsWith('data:') || url.startsWith('blob:');
};

const isFirstPartyURL = (url: string) => {
  return (
    url.startsWith('/') ||
    (process.env.EXPO_PUBLIC_BASE_URL && url.startsWith(process.env.EXPO_PUBLIC_BASE_URL))
  );
};

const isSecondPartyURL = (url: string) => {
  return url.startsWith('/_create/');
};

// An /api route on our own backend (relative "/api/…" or the absolute base-URL form). Used only
// by the misrouted-API guard below.
const isApiURL = (url: string) => {
  const base = process.env.EXPO_PUBLIC_BASE_URL;
  const path = base && url.startsWith(base) ? url.slice(base.length) : url;
  return path.startsWith('/api/') || path === '/api';
};

// Fail-closed deadline for first-party requests (AUDIT_2026-09 A-02). Every React-Query
// queryFn in the app calls this wrapper with no AbortSignal, so a request that stalls at the
// TCP level (captive Wi-Fi, half-open socket, backend cold start) used to never settle:
// `isFetching` stayed true forever and the screen showed an endless spinner — the class of
// bug that got App Store build 16 rejected. When the caller supplies no signal we attach our
// own and abort after FIRST_PARTY_TIMEOUT_MS, which turns the hang into a normal rejection
// that React-Query retries once and then surfaces through the screens' existing error
// states. The timer is cleared as soon as the response HEADERS arrive, so a slow body
// download or a streaming (SSE) response is never cut off mid-way. A caller-supplied
// signal is respected as-is (no deadline is added on top of it).
export const FIRST_PARTY_TIMEOUT_MS = 15_000;

const withDeadline = (init: Params[1] | undefined) => {
  if (init?.signal) {
    return { signal: init.signal, clear: () => {} };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FIRST_PARTY_TIMEOUT_MS);
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
};

// The sign-in bridge routes 401 as part of their normal protocol; never treat those as an
// expired session.
const isAuthBridgeURL = (url: string) => {
  const base = process.env.EXPO_PUBLIC_BASE_URL;
  const path = base && url.startsWith(base) ? url.slice(base.length) : url;
  return path.startsWith('/api/auth/');
};

// Test-only: clear the one-shot guard between cases.
export const __resetSessionExpiryForTests = resetExpiry;

// Rolling session refresh: the server hands a fresh token back in this header on a successful, authenticated
// /api response once the one we sent has aged (anything/apps/web/src/app/api/utils/sessionGuard.js). Keep it:
// the 30-day lifetime restarts on every day of use. Applied through the auth store only while the signed-in
// session is still the one that sent the request, and never while the launch gate is deciding; the next
// request refreshes again. Anything wrong with the value is ignored (the old token keeps working until it expires).
const REFRESHED_TOKEN_HEADER = 'x-pawpi-refreshed-token';

const handleRefreshedToken = (response: Response, sentJwt: string) => {
  try {
    if (isLaunchGateOpen()) return;
    const refreshed = response.headers?.get?.(REFRESHED_TOKEN_HEADER);
    if (!refreshed) return;
    const { useAuthStore } = require('@/utils/auth/store');
    if (useAuthStore.getState().applyRefreshedToken(sentJwt, refreshed)) {
      trackAuthDiag('token_refreshed');
    }
  } catch {
    // refresh is best-effort; it must never break the request it rode in on
  }
};

// A first-party /api 401 while a bearer was attached. It is a dead session ONLY if it carries the
// server's `session_expired` code, or one re-check against GET /api/session confirms it (see
// utils/auth/sessionHealth). A bare 401 that the re-check does not confirm — and any network error —
// leaves the user signed in. While the launch gate is open the EntryPoint owns the decision.
const handleUnauthorized = (response: Response, jwt: string) => {
  if (isLaunchGateOpen()) return;
  if (hasSessionExpiredHeader(response)) {
    expireSession({ reason: 'code', jwt });
    return;
  }
  isSessionDead({ response, jwt })
    .then((verdict) => {
      if (!verdict.dead) {
        if (verdict.recheck === 'alive') trackAuthDiag('recheck_alive');
        return;
      }
      expireSession({ reason: verdict.via === 'code' ? 'code' : 'recheck', jwt });
    })
    .catch(() => {
      // never let session handling break the request itself
    });
};

const EMAIL_REQUIRED_HEADER = 'x-pawpi-required';
const EMAIL_REQUIRED_VALUE = 'email-verification';

// A first-party /api 403 can carry { code: "pet_access_revoked" }: the person was a member of a shared pet and no longer is (the owner revoked
// them, they left, or the grant expired). Learn it from a CLONE of the body (the caller still reads the original) and refetch the pet
// lists so the app stops showing the dog at once. Fire-and-forget; modules are required lazily to keep this entry-file graph small.
const handleForbidden = (response: Response) => {
  // A paid feature (Quick add voice, AI document reading) refused because this new account has not confirmed its email yet
  // (anything/apps/web/src/app/api/utils/emailVerification.js): open the "Confirm your email" sheet.
  try {
    if (response.headers?.get?.(EMAIL_REQUIRED_HEADER) === EMAIL_REQUIRED_VALUE) {
      require('@/store/emailVerificationStore').default.getState().show();
      return;
    }
  } catch {
    // the sheet is a convenience; the caller still gets the 403
  }
  try {
    const { onForbiddenResponse } = require('@/utils/petAccess');
    const { queryClient } = require('@/utils/queryClient');
    onForbiddenResponse(response, queryClient).catch(() => {});
  } catch {
    // never let access bookkeeping break the request itself
  }
};

type Params = Parameters<typeof expoFetch>;
const fetchToWeb = async function fetchWithHeaders(...args: Params) {
  const firstPartyURL = process.env.EXPO_PUBLIC_BASE_URL;
  const secondPartyURL = process.env.EXPO_PUBLIC_PROXY_BASE_URL;
  const [input, init] = args;
  const url = getURLFromArgs(input, init);
  if (!url) {
    return expoFetch(input, init);
  }

  if (isFileURL(url)) {
    return originalFetch(input, init);
  }

  const isExternalFetch = !isFirstPartyURL(url);
  // we should not add headers to requests that don't go to our own server
  if (isExternalFetch) {
    return expoFetch(input, init);
  }

  let finalInput = input;
  const baseURL = isSecondPartyURL(url) ? secondPartyURL : firstPartyURL;
  if (typeof input === 'string') {
    finalInput = input.startsWith('/') ? `${baseURL}${input}` : input;
  } else {
    return expoFetch(input, init);
  }

  const initHeaders = init?.headers ?? {};
  const finalHeaders = new Headers(initHeaders);

  const headers = {
    'x-createxyz-project-group-id': process.env.EXPO_PUBLIC_PROJECT_GROUP_ID,
    host: process.env.EXPO_PUBLIC_HOST,
    'x-forwarded-host': process.env.EXPO_PUBLIC_HOST,
    'x-createxyz-host': process.env.EXPO_PUBLIC_HOST,
  };

  for (const [key, value] of Object.entries(headers)) {
    if (value) {
      finalHeaders.set(key, value);
    }
  }

  // Must pass the same options the auth store writes with — a bare read hits a
  // different Keychain service and silently returns null, stripping the
  // Authorization header off every first-party request. See ./auth/secureStore.
  // The parsed session is cached in memory (./auth/tokenCache, kept in sync by the auth store), so the Keychain
  // is read at most until the first successful read instead of before every request.
  const auth = await loadCachedAuth(() =>
    SecureStore.getItemAsync(authKey, secureStoreOptions).then((stored) => (stored ? JSON.parse(stored) : null)),
  );

  if (auth) {
    finalHeaders.set('authorization', `Bearer ${auth.jwt}`);
  }

  // expo/fetch can't serialize a multipart FormData body on any platform: on web it
  // omits the multipart boundary (server sees 400 "file is required"); on native it
  // rejects RN's { uri, name, type } file part ("Unsupported FormDataPart
  // implementation"). The platform-native fetch handles both correctly, so route all
  // FormData bodies through it. Non-FormData requests stay on expo/fetch so
  // streaming/SSE is unaffected.
  const isFormDataBody =
    typeof FormData !== 'undefined' && init?.body instanceof FormData;
  const fetchImpl = isFormDataBody ? originalFetch : expoFetch;

  const deadline = withDeadline(init);
  let response: Awaited<ReturnType<typeof fetchImpl>>;
  try {
    response = await fetchImpl(finalInput, {
      ...init,
      // The app is signed in by the Bearer token above, never by a cookie. The native cookie jar is shared with the
      // email sign-in WebView and outlives a sign-out, so a leftover session cookie of the PREVIOUS account rode along
      // on every request and the server answered as that account ("every Google account lands on Mango", 1.0.7 (40)).
      // Send no cookies unless a caller asks for them explicitly (the sign-in WebView's token read does).
      credentials: init?.credentials ?? 'omit',
      headers: finalHeaders,
      signal: deadline.signal,
    });
  } finally {
    deadline.clear();
  }

  // Expired / revoked session (AUDIT_2026-09 A-07, refined). A 401 on an /api route while we were
  // sending a bearer MAY mean the stored JWT is dead — but a 401 is not proof: it used to sign the
  // user out for ANY 401, including business errors and transient proxy answers. handleUnauthorized
  // only drops the session when the 401 carries the server's `session_expired` code or one re-check
  // confirms it; a dead session then drops the session (which also clears the React-Query cache) and
  // sends the user to Welcome, once. Guards: only first-party /api URLs, only when a bearer was
  // actually attached (an unauthenticated 401 is the caller's business), and never for the auth
  // bridge itself (/api/auth/*), which legitimately 401s during sign-in. The auth store + router are
  // required lazily so this entry-file module keeps zustand/expo-router out of its import graph
  // (see utils/auth/secureStore).
  if (auth && isApiURL(url) && !isAuthBridgeURL(url)) {
    // Remember that this response answers a request WITH a token: a session_expired code on a response
    // that did not (see utils/auth/sessionHealth) says nothing about the stored session.
    markBearerSent(response);
    if (response.status === 401) {
      handleUnauthorized(response, auth.jwt);
    } else if (response.status === 403) {
      handleForbidden(response);
    } else if (response.status >= 200 && response.status < 400) {
      handleRefreshedToken(response, auth.jwt);
    }
  }

  // Misrouted-API guard: a backend that is MISSING an /api route serves the SPA app-shell —
  // HTTP 200 with an HTML body. Callers do `if (!res.ok) throw; await res.json()`, so res.ok is
  // true and res.json() then throws a cryptic SyntaxError, surfacing as confusing failures
  // app-wide. When an /api route returns an OK status but an HTML content-type, fail cleanly here
  // with a clear message instead. Left untouched: legitimate JSON, non-OK responses (the existing
  // error path — the guard only runs when res.ok), and intentionally non-JSON endpoints
  // (text/calendar ICS, etc. — only text/html trips this).
  if (isApiURL(url) && response.ok) {
    const contentType = response.headers?.get?.('content-type') ?? '';
    if (contentType.includes('text/html')) {
      throw new Error(
        `Unexpected HTML response from API route "${url}" (status ${response.status}). ` +
          'The backend is likely missing this endpoint.',
      );
    }
  }

  return response;
};

// Anonymous API telemetry (api_call + error api|network): observes only the URL, the status and the elapsed
// time. It never reads a response body, never alters the request/response and never throws. /api/telemetry/*
// is skipped inside recordApiCall (no feedback loop). The module is required lazily so this entry-file module
// keeps the telemetry import graph out of startup. A response without a numeric status (never the case for a
// real fetch) is not recorded.
const recordApiTelemetry = (
  input: Params[0],
  status: number | null,
  startedAt: number,
  error?: unknown,
) => {
  try {
    const url = getURLFromArgs(input as Parameters<typeof fetch>[0]);
    if (!url) return;
    const { recordApiCall } = require('@/telemetry/apiTelemetry');
    recordApiCall({ url, status, startedAt, error });
  } catch {
    // telemetry must never affect a request
  }
};

const fetchWithTelemetry = async function fetchWithTelemetry(...args: Params) {
  const startedAt = Date.now();
  let response: Awaited<ReturnType<typeof fetchToWeb>>;
  try {
    response = await fetchToWeb(...args);
  } catch (error) {
    recordApiTelemetry(args[0], null, startedAt, error);
    throw error;
  }
  if (typeof response?.status === 'number') {
    recordApiTelemetry(args[0], response.status, startedAt);
  }
  return response;
};

// Replays from the offline outbox go straight here: they must never be queued a second time.
export const replayFetch = fetchWithTelemetry;

// Offline saves (TestFlight 2026-12-08, item 2.5): an allow-listed health save made with no connection is kept on the
// phone and sent when the phone is back online, instead of failing with "Could not save". Everything else is untouched.
// The outbox module is required lazily (and only for a write) to keep this entry-file module's import graph small.
// A first-party request just got an answer: the phone is online, so saves still waiting in the outbox can go now
// instead of on the next timer tick (TestFlight build 43: a dose marked offline never synced after reconnecting).
const kickOutboxAfter = (input: Params[0], response: any) => {
  try {
    if (typeof input !== 'string' || !isFirstPartyURL(input) || typeof response?.status !== 'number') return;
    if (response.status >= 500) return;
    require('@/utils/offlineOutbox').kickOutbox();
  } catch {
    // never affects the request
  }
};

const fetchWithOutbox = async function fetchWithOutbox(...args: Params) {
  const [input, init] = args;
  if (typeof input !== 'string' || !init?.method || /^get$/i.test(init.method)) {
    const response = await fetchWithTelemetry(...args);
    kickOutboxAfter(input, response);
    return response;
  }
  let outbox: any;
  try {
    outbox = require('@/utils/offlineOutbox');
  } catch {
    return fetchWithTelemetry(...args);
  }
  if (!outbox.isQueueableWrite(input, init)) {
    return fetchWithTelemetry(...args);
  }
  return outbox.sendOrQueue(input, init, (url: string, sendInit: Params[1]) => fetchWithTelemetry(url, sendInit));
};

export default fetchWithOutbox;
