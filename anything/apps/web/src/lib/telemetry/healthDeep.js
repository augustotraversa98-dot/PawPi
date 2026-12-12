// GET /api/health/deep logic: a cheap `select 1` against the database with a hard timeout.
// Public + unauthenticated by design (an uptime probe), so the body carries NOTHING sensitive:
// { ok, db_ms, version } only -- no error text, host, env or connection details.
//
// Uses the global `pool` directly -- NOT the request-transaction `sql` proxy -- so a probe never takes
// part in an identity transaction and works even when no request context exists. `select 1` touches no
// table, so RLS is irrelevant.

import { metrics } from '@opentelemetry/api';
import { pool } from '@/app/api/utils/sql';

export const DEEP_HEALTH_TIMEOUT_MS = 3000;

/** Short git sha of the running deploy, or 'dev'. Same source as service.version in instrumentation.mjs. */
export function appVersion(env = process.env) {
  return env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 7) || 'dev';
}

let lastOk = null; // null until the first probe, so we never report a made-up value
const meter = metrics.getMeter('pawpi-health', '1.0.0');
// No `unit`: unit "1" would make a Prometheus translator append `_ratio` to the name.
meter
  .createObservableGauge('pawpi_health_deep_ok', {
    description: '1 if the last /api/health/deep probe reached the database, 0 if it failed',
  })
  .addCallback((obs) => {
    if (lastOk !== null) obs.observe(lastOk ? 1 : 0);
  });

/**
 * Run the probe. `query` is injectable for tests; default is `select 1` on the global pool.
 * @returns {Promise<{ok: boolean, db_ms: number, version: string}>}
 */
export async function runDeepHealth({
  query = () => pool`select 1 as ok`,
  timeoutMs = DEEP_HEALTH_TIMEOUT_MS,
  version = appVersion(),
} = {}) {
  const started = Date.now();
  let timer;
  let ok = false;
  let pending;
  try {
    pending = query();
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
    });
    await Promise.race([pending, timeout]);
    ok = true;
  } catch {
    ok = false;
    try {
      pending?.cancel?.(); // free the pooled connection if the query is still running
    } catch {}
    // swallow a late rejection of the abandoned query so it can't surface as unhandledRejection
    Promise.resolve(pending).catch(() => {});
  } finally {
    clearTimeout(timer);
  }
  lastOk = ok;
  return { ok, db_ms: Date.now() - started, version };
}

// The public route answers from ONE shared probe. /api/health/deep needs no sign-in, so a flood of calls (a script, or
// every uptime checker at once) used to run one `select 1` each, every one of them taking a pooled database connection
// away from real requests. Calls that arrive while a probe is running share it, and its answer is reused for
// SHARED_PROBE_TTL_MS after it finishes, so at most about one probe per second reaches the database however many
// calls arrive. db_ms is the shared probe's own time.
export const SHARED_PROBE_TTL_MS = 1000;
let shared = null; // { promise, finishedAt }

/** @returns {Promise<{ok: boolean, db_ms: number, version: string}>} */
export function sharedDeepHealth({ run = runDeepHealth, now = Date.now, ttlMs = SHARED_PROBE_TTL_MS } = {}) {
  if (shared && (shared.finishedAt === null || now() - shared.finishedAt < ttlMs)) return shared.promise;
  const entry = { promise: null, finishedAt: null };
  entry.promise = Promise.resolve()
    .then(() => run())
    .catch(() => ({ ok: false, db_ms: 0, version: appVersion() }))
    .finally(() => {
      entry.finishedAt = now();
    });
  shared = entry;
  return entry.promise;
}

/** Test seam: forget the shared probe. */
export function resetSharedDeepHealth() {
  shared = null;
}

// Self-probe (sweep 2026-12-10). The P1-HealthDeepFailing alert reads pawpi_health_deep_ok, but the gauge only had a value
// after someone called /api/health/deep, and the Synthetic Monitoring checks that were meant to call it every 5 min were
// never applied (they need GRAFANA_SM_* on the laptop). With no value the alert sits in "no data" = OK, so a database outage
// would not have paged. The server now runs the same `select 1` probe on its own every minute, so the gauge (and the alert)
// always has a current value. Uses the global pool (never a request transaction), so it is not counted in pawpi_db_* metrics.
export const SELF_PROBE_INTERVAL_MS = 60_000;
let selfProbeTimer = null;

/**
 * Idempotent; never throws. Production only by default (never in tests or local dev). The timer is unref'd so it can never
 * keep the process alive, and an overlapping probe is skipped (a probe takes at most DEEP_HEALTH_TIMEOUT_MS anyway).
 * @returns {boolean} true when a probe loop is running after the call
 */
export function startDeepHealthSelfProbe({
  env = process.env,
  intervalMs = SELF_PROBE_INTERVAL_MS,
  run = runDeepHealth,
  schedule = setInterval,
} = {}) {
  if (selfProbeTimer) return true;
  try {
    if (env.NODE_ENV !== 'production' || env.VITEST || !env.DATABASE_URL || env.HEALTH_SELF_PROBE === 'off') return false;
    let inFlight = false;
    const tick = () => {
      if (inFlight) return;
      inFlight = true;
      Promise.resolve()
        .then(() => run())
        .catch(() => {})
        .finally(() => {
          inFlight = false;
        });
    };
    selfProbeTimer = schedule(tick, intervalMs);
    selfProbeTimer?.unref?.();
    tick(); // first value right after boot instead of a minute of "no data"
    return true;
  } catch {
    return false;
  }
}

/** Test helper: stop the loop so the next start can run again. */
export function stopDeepHealthSelfProbe(clear = clearInterval) {
  if (selfProbeTimer) clear(selfProbeTimer);
  selfProbeTimer = null;
}
