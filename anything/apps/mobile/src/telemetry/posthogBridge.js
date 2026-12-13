// PostHog SDK in the app (Phase 1): crash/error tracking with stack traces, MASKED session replay, feature flags.
// See docs/observability/posthog.md and docs/privacy/telemetry.md.
//
// It runs ONLY when all of these hold, and stops as soon as one does not:
//   - the user's "Help improve PawPi (anonymous)" switch is ON (the same switch as the first-party telemetry);
//   - GET /api/telemetry/config answered enabled:true AND carried a `posthog` block (server: POSTHOG_APP_ENABLED=true);
//   - a native iOS/Android build (never on web).
// The module is required LAZILY, so jest, web and Expo Go never load it, and every call is guarded: it can never
// break the app. The app's own anonymous events still go only to PawPi's server; this SDK does not duplicate them.
//
// Privacy settings (do not loosen without updating the privacy docs and store labels):
//   - personProfiles 'never' + no identify(): anonymous, never linked to the PawPi account;
//   - disableGeoip: PostHog does not resolve a location from the request IP;
//   - replay masks ALL text, text inputs, images and system pickers; no console logs, no network capture;
//   - no touch/screen autocapture and no lifecycle events.

let client = null;
let wantActive = false;
let chain = Promise.resolve();

export const POSTHOG_OPTIONS = Object.freeze({
  personProfiles: 'never',
  disableGeoip: true,
  captureAppLifecycleEvents: false,
  persistence: 'file',
  enableSessionReplay: true,
  sessionReplayConfig: {
    maskAllTextInputs: true,
    maskAllImages: true,
    maskAllSandboxedViews: true,
    captureLog: false,
    captureNetworkTelemetry: false,
  },
  errorTracking: {
    autocapture: { uncaughtExceptions: true, unhandledRejections: true, nativeCrashes: true, console: false },
  },
});

const HOST_RE = /^https:\/\/[a-z0-9.-]+$/i;
const TOKEN_RE = /^phc_[A-Za-z0-9_-]{10,100}$/;

/** The `posthog` block of the telemetry config, validated; null when absent or malformed. */
export function readPosthogConfig(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const token = typeof raw.token === 'string' ? raw.token.trim() : '';
  const host = typeof raw.host === 'string' ? raw.host.trim().replace(/\/+$/, '') : '';
  if (!TOKEN_RE.test(token) || !HOST_RE.test(host)) return null;
  return { token, host };
}

function defaultLoad() {
  // eslint-disable-next-line global-require
  return require('./posthogLoader').loadPostHog();
}

let load = defaultLoad;

/**
 * Bring the SDK in line with the telemetry state. Calls are serialised; never throws or rejects.
 * @param {{ active: boolean, posthog?: {token: string, host: string} | null }} s
 */
export function syncPosthog(s) {
  wantActive = !!(s && s.active && s.posthog);
  const cfg = wantActive ? readPosthogConfig(s.posthog) : null;
  chain = chain
    .then(async () => {
      if (wantActive && cfg) {
        if (!client) {
          const PostHog = load();
          if (!PostHog) return;
          client = new PostHog(cfg.token, { host: cfg.host, ...POSTHOG_OPTIONS });
        }
        if (client.optedOut) await client.optIn();
      } else if (client && !client.optedOut) {
        await client.optOut(); // stops replay; persisted until optIn
        client.reset(); // a fresh anonymous id if the user opts back in
      }
    })
    .catch(() => {});
  return chain;
}

/** Report a caught error with its stack (e.g. from an error boundary). No-op when the SDK is not running. */
export function capturePosthogException(error, props) {
  try {
    if (client && wantActive && !client.optedOut) client.captureException(error, props);
  } catch {
    // never throws
  }
}

/** Feature flag value (undefined when the SDK is not running or the flag is unknown). */
export function getFeatureFlag(key) {
  try {
    return client && wantActive && !client.optedOut ? client.getFeatureFlag(key) : undefined;
  } catch {
    return undefined;
  }
}

/** Test hooks. */
export function __setPosthogLoaderForTests(fn) {
  load = fn || defaultLoad;
  client = null;
  wantActive = false;
  chain = Promise.resolve();
}
export function __posthogClientForTests() {
  return client;
}
