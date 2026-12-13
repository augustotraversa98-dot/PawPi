// Server-side forwarder to PostHog (EU Cloud by default). Phase 0 of docs/observability/posthog.md:
//   1. the ALREADY-ALLOWLISTED anonymous client events accepted by /api/telemetry/events (ingest.js), and
//   2. metadata of the server's Claude calls ($ai_generation: model, tokens, latency, status; anthropicFetch.js).
//
// Same contract as loki.js (01-TELEMETRY-CONTRACT.md principle 4): it can NEVER break or slow a request.
//   - No-op unless POSTHOG_PROJECT_TOKEN is set (POSTHOG_HOST defaults to https://eu.i.posthog.com).
//   - POSTHOG_FORWARD_ENABLED=false turns it off without removing the token. The client kill switch
//     (TELEMETRY_INGEST_ENABLED=false) still stops client events before they ever reach this module.
//   - push() only appends to a bounded queue; sends happen off the request path with a timeout; errors are swallowed.
//
// PRIVACY (docs/privacy/telemetry.md):
//   - Nothing new is collected. Client events carry exactly what Loki already gets: the random install_id /
//     session_id, app/OS version, platform, locale and the validated allowlisted props. Never an account id.
//   - Every event is sent with $process_person_profile=false (anonymous: no person profiles) and $geoip_disable=true
//     (PostHog would otherwise geolocate the Railway server's IP; the user's IP never reaches PostHog at all).
//   - AI events carry NO prompt, transcript, pet data or model output: only model, token counts, latency and status.

const DEFAULT_HOST = 'https://eu.i.posthog.com';
const BATCH_PATH = '/batch/';
const LIB = 'pawpi-server';

/** PostHog settings from env, or null (=> no-op). */
export function posthogConfigFromEnv(env = process.env) {
  if (env.POSTHOG_FORWARD_ENABLED === 'false') return null;
  const token = env.POSTHOG_PROJECT_TOKEN?.trim();
  if (!token) return null;
  const host = (env.POSTHOG_HOST?.trim() || DEFAULT_HOST).replace(/\/+$/, '');
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(host)) return null;
  return { token, host, url: host + BATCH_PATH };
}

/**
 * What the APP may use to start its own PostHog SDK (Phase 1: errors, masked replay, flags), returned by
 * GET /api/telemetry/config. Off unless POSTHOG_APP_ENABLED=true (a separate switch, so the server forwarding can
 * run without the SDK and the SDK can be stopped remotely). The project token is a public, write-only key by design.
 */
export function posthogAppConfig(env = process.env) {
  if (env.POSTHOG_APP_ENABLED !== 'true') return null;
  const cfg = posthogConfigFromEnv(env);
  return cfg ? { token: cfg.token, host: cfg.host } : null;
}

/**
 * @param {object} [opts]
 * @param {() => ({token: string, url: string} | null)} [opts.getConfig]
 * @param {typeof fetch} [opts.fetchImpl]
 * @param {number} [opts.flushMs=5000]
 * @param {number} [opts.maxBatch=200]
 * @param {number} [opts.maxQueue=5000]  the OLDEST events are dropped beyond it
 * @param {number} [opts.timeoutMs=5000]
 */
export function createPosthogShipper({
  getConfig = () => posthogConfigFromEnv(),
  fetchImpl = (...a) => globalThis.fetch(...a),
  flushMs = 5000,
  maxBatch = 200,
  maxQueue = 5000,
  timeoutMs = 5000,
} = {}) {
  let queue = [];
  let timer = null;
  let inflight = false;
  const stats = { queued: 0, sent: 0, failed: 0, dropped: 0 };

  function schedule() {
    if (timer) return;
    try {
      timer = setTimeout(() => {
        timer = null;
        void flush();
      }, flushMs);
      timer.unref?.();
    } catch {
      timer = null;
    }
  }

  async function send(batch, config) {
    const ctrl = new AbortController();
    let abort;
    const deadline = new Promise((_, reject) => {
      abort = setTimeout(() => {
        ctrl.abort();
        reject(new Error('posthog timeout'));
      }, timeoutMs);
      abort.unref?.();
    });
    try {
      const res = await Promise.race([
        fetchImpl(config.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ api_key: config.token, batch }),
          signal: ctrl.signal,
        }),
        deadline,
      ]);
      if (res && res.ok === false) throw new Error('posthog rejected');
      stats.sent += batch.length;
    } finally {
      clearTimeout(abort);
    }
  }

  /** Send one batch of what is queued. Never throws, never rejects. */
  async function flush() {
    try {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (inflight || queue.length === 0) return;
      const config = getConfig();
      if (!config) {
        stats.dropped += queue.length;
        queue = [];
        return;
      }
      inflight = true;
      const batch = queue.slice(0, maxBatch);
      queue = queue.slice(batch.length);
      try {
        await send(batch, config);
      } catch {
        stats.failed += batch.length; // dropped on purpose: no retries, bounded memory
      } finally {
        inflight = false;
      }
      if (queue.length >= maxBatch) void flush();
      else if (queue.length) schedule();
    } catch {
      inflight = false;
    }
  }

  /**
   * Queue one PostHog event. @returns {boolean} whether it was queued.
   * @param {{event: string, distinct_id: string, properties?: object, timestamp?: string}} e
   */
  function capture(e) {
    try {
      if (!getConfig()) return false;
      if (!e || typeof e.event !== 'string' || typeof e.distinct_id !== 'string') return false;
      queue.push({
        event: e.event,
        properties: {
          ...(e.properties || {}),
          distinct_id: e.distinct_id,
          $process_person_profile: false,
          $geoip_disable: true,
          $lib: LIB,
        },
        ...(e.timestamp ? { timestamp: e.timestamp } : {}),
      });
      stats.queued += 1;
      if (queue.length > maxQueue) {
        const over = queue.length - maxQueue;
        queue = queue.slice(over);
        stats.dropped += over;
      }
      if (queue.length >= maxBatch) void flush();
      else schedule();
      return true;
    } catch {
      return false;
    }
  }

  return {
    capture,
    flush,
    stats: () => ({ ...stats, pending: queue.length }),
    reset() {
      queue = [];
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}

/** Process-wide shipper (reads POSTHOG_* from env on use). */
export const posthog = createPosthogShipper();

/**
 * One accepted client event (ingest.js) -> PostHog event. `t` is ms since the session started on the phone; we
 * place each event at receivedAt - (latest t in the batch - t), so events keep their order for funnels.
 */
export function clientEventToPosthog(event, envelope, { receivedAt, maxT }) {
  const ts = new Date(receivedAt - Math.max(0, (maxT ?? event.t) - event.t));
  return {
    event: event.name,
    distinct_id: envelope.install_id,
    timestamp: ts.toISOString(),
    properties: {
      ...event.props,
      session_id: envelope.session_id,
      app_version: envelope.app_version,
      build: envelope.build,
      platform: envelope.platform,
      $os: envelope.platform,
      os_major: envelope.os_major,
      locale: envelope.locale,
      source: 'app_telemetry',
    },
  };
}

const int = (v) => (Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined);

/**
 * Metadata-only $ai_generation event for one Claude call. NEVER pass prompt/response content here.
 * @param {{feature: string, model?: string, status: number, latencyMs: number, usage?: object, stopReason?: string}} g
 */
export function aiGenerationEvent(g) {
  const u = g.usage || {};
  const properties = {
    $ai_provider: 'anthropic',
    $ai_model: typeof g.model === 'string' ? g.model : undefined,
    $ai_latency: Math.round(g.latencyMs) / 1000,
    $ai_http_status: g.status,
    $ai_is_error: !(g.status >= 200 && g.status < 300),
    $ai_input_tokens: int(u.input_tokens),
    $ai_output_tokens: int(u.output_tokens),
    $ai_cache_read_input_tokens: int(u.cache_read_input_tokens),
    $ai_cache_creation_input_tokens: int(u.cache_creation_input_tokens),
    $ai_stop_reason: typeof g.stopReason === 'string' ? g.stopReason : undefined,
    feature: g.feature,
  };
  for (const k of Object.keys(properties)) if (properties[k] === undefined) delete properties[k];
  return { event: '$ai_generation', distinct_id: 'pawpi-server', properties };
}
