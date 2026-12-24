// Probe-burst detection and progressive backoff for /api.
//
// An attacker who learns from errors sends many requests that fail: guessed ids (404/403), malformed values (400/422),
// expired or forged tokens (401), and inputs that crash something (5xx). A real person's app produces a handful of those
// a minute at most. This middleware counts the failing answers each sender (IPv4 address or IPv6 /64, hashed; see
// senderAddress.js) gets and:
//   1. ALERTS when one sender gets more than ALERT_4XX client errors or ALERT_5XX server errors inside one minute:
//      a structured warning in the server log (Loki) and, at most once per ALERT_EMAIL_COOLDOWN_MS per instance, an
//      email to every platform admin. Neither contains the address itself, only a short hash and counts.
//   2. BLOCKS a sender that keeps going (BLOCK_4XX client errors inside one minute) with a 429 for a growing time:
//      1 minute, then 2, 4, 8 ... up to 1 hour for each repeat within the hour (progressive backoff). A sender that
//      behaves for an hour starts again from 1 minute.
//
// The counters live in this instance's memory: cheap, never touches the database on the normal path, and each
// instance sees roughly its share of a burst. Thresholds are far above anything the app does on its own, and many
// people behind one carrier address will not reach them; blocking applies only to /api, never to /api/health or the
// internal (secret-protected) cron routes. 429 answers (from any limiter) are not counted, so a block cannot feed itself.

import { createHash } from 'node:crypto';
import { senderNetwork, visitorCountry } from './senderAddress.js';

export const WINDOW_MS = 60 * 1000;
export const ALERT_4XX = 100;
export const ALERT_5XX = 30;
export const BLOCK_4XX = 250;
export const BLOCK_BASE_MS = 60 * 1000;
export const BLOCK_MAX_MS = 60 * 60 * 1000;
export const STRIKE_RESET_MS = 60 * 60 * 1000;
export const ALERT_EMAIL_COOLDOWN_MS = 30 * 60 * 1000;
const MAX_SENDERS = 20000;

const MESSAGES = {
  en: "You're doing that a bit too fast. Take a short break and try again.",
  es: 'Estás haciendo eso demasiado rápido. Esperá un momento y volvé a intentar.',
};

// Statuses that mean "the request was wrong" (what a prober collects). 429 and 413 are deliberately absent.
const COUNTED_4XX = new Set([400, 401, 403, 404, 405, 409, 410, 422]);

export function isExemptPath(path) {
  const p = String(path ?? '').toLowerCase();
  return p === '/api/health' || p.startsWith('/api/health/') || p.startsWith('/api/internal/');
}

const shortHash = (value) => createHash('sha256').update(value).digest('hex').slice(0, 12);

/** The guard's state machine, separate from Hono so it is easy to test with a fake clock. */
export function createProbeTracker({ now = Date.now } = {}) {
  const senders = new Map();

  function entry(key) {
    let e = senders.get(key);
    if (!e) {
      if (senders.size >= MAX_SENDERS) {
        // Drop the oldest entry (Map keeps insertion order).
        senders.delete(senders.keys().next().value);
      }
      e = { c4: [], c5: [], blockedUntil: 0, strikes: 0, lastStrikeAt: 0, alerted4: 0, alerted5: 0 };
      senders.set(key, e);
    }
    return e;
  }

  const trim = (list, t) => {
    while (list.length && list[0] <= t - WINDOW_MS) list.shift();
  };

  return {
    /** Milliseconds this sender is still blocked for (0 = not blocked). */
    blockedFor(key) {
      const e = senders.get(key);
      if (!e) return 0;
      return Math.max(0, e.blockedUntil - now());
    },
    /**
     * Record one answer. Returns { alert: '4xx'|'5xx'|null, blockedMs: number } — alert is set once per burst,
     * blockedMs > 0 when this answer started a new block.
     */
    record(key, status) {
      const is4 = COUNTED_4XX.has(status);
      const is5 = status >= 500 && status <= 599;
      if (!is4 && !is5) return { alert: null, blockedMs: 0, count4: 0, count5: 0 };
      const t = now();
      const e = entry(key);
      const list = is4 ? e.c4 : e.c5;
      list.push(t);
      trim(e.c4, t);
      trim(e.c5, t);
      // Keep memory bounded: nothing past the block threshold changes any decision.
      if (e.c4.length > BLOCK_4XX + 1) e.c4.splice(0, e.c4.length - (BLOCK_4XX + 1));
      if (e.c5.length > ALERT_5XX * 4) e.c5.splice(0, e.c5.length - ALERT_5XX * 4);

      let alert = null;
      if (is4 && e.c4.length >= ALERT_4XX && t - e.alerted4 > WINDOW_MS) {
        e.alerted4 = t;
        alert = '4xx';
      } else if (is5 && e.c5.length >= ALERT_5XX && t - e.alerted5 > WINDOW_MS) {
        e.alerted5 = t;
        alert = '5xx';
      }

      let blockedMs = 0;
      if (is4 && e.c4.length >= BLOCK_4XX && e.blockedUntil <= t) {
        if (t - e.lastStrikeAt > STRIKE_RESET_MS) e.strikes = 0;
        blockedMs = Math.min(BLOCK_MAX_MS, BLOCK_BASE_MS * 2 ** e.strikes);
        e.strikes += 1;
        e.lastStrikeAt = t;
        e.blockedUntil = t + blockedMs;
        e.c4 = [];
      }
      return { alert, blockedMs, count4: e.c4.length, count5: e.c5.length };
    },
    size: () => senders.size,
  };
}

function blockedResponse(request, retryAfterSeconds) {
  const header = request?.headers?.get?.('accept-language') || '';
  const lang = /^\s*en\b/i.test(header) ? 'en' : 'es';
  return Response.json(
    {
      error: MESSAGES[lang],
      code: 'rate_limited',
      message_en: MESSAGES.en,
      message_es: MESSAGES.es,
      retry_after_seconds: retryAfterSeconds,
    },
    { status: 429, headers: { 'Retry-After': String(retryAfterSeconds), 'Cache-Control': 'no-store' } },
  );
}

// Email every platform admin. Best-effort, never throws, no address in the text.
let lastEmailAt = 0;
async function defaultNotifyAdmins(summary, { now = Date.now } = {}) {
  const t = now();
  if (t - lastEmailAt < ALERT_EMAIL_COOLDOWN_MS) return;
  lastEmailAt = t;
  try {
    const [{ default: sql }, { sendEmail }] = await Promise.all([import('./sql.js'), import('./email/index.js')]);
    const admins = await sql`SELECT email FROM app_admin_recipients()`;
    const text = [
      'PawPi saw a burst of failing API requests from one sender, the pattern of someone probing the API.',
      '',
      `Kind:     ${summary.kind === '5xx' ? 'server errors (5xx)' : 'client errors (4xx: not found / forbidden / invalid)'}`,
      `Count:    ${summary.count} in the last minute`,
      `Sender:   #${summary.sender} (hashed; the address is not stored)`,
      ...(summary.country ? [`Country:  ${summary.country} (as Cloudflare saw it)`] : []),
      summary.blockedMs ? `Action:   blocked for ${Math.round(summary.blockedMs / 1000)} s (grows on repeat)` : 'Action:   watching (not blocked yet)',
      '',
      'Nothing is needed if this stops. Search the server logs for "security.probe_burst" for the routes involved.',
    ].join('\n');
    for (const admin of admins ?? []) {
      if (admin?.email) await sendEmail({ to: admin.email, subject: 'PawPi security: API probe burst detected', text });
    }
  } catch (error) {
    console.error('[probeGuard] admin alert failed:', error?.message || error);
  }
}

/**
 * Hono middleware for /api/*. Register early (right after the request-id / metrics middleware), so it sees the final
 * status of every route, including app.onError's 500s.
 */
export function probeGuard({ tracker = createProbeTracker(), notifyAdmins = defaultNotifyAdmins } = {}) {
  return async (c, next) => {
    if (isExemptPath(c.req.path)) return next();
    const network = senderNetwork(c.req.raw);
    if (!network) return next();
    const key = shortHash(network);

    const remaining = tracker.blockedFor(key);
    if (remaining > 0) return blockedResponse(c.req.raw, Math.ceil(remaining / 1000));

    await next();

    try {
      const status = c.res?.status ?? 0;
      const { alert, blockedMs, count4, count5 } = tracker.record(key, status);
      if (alert || blockedMs) {
        const kind = alert ?? '4xx';
        const count = kind === '5xx' ? count5 : Math.max(count4, blockedMs ? BLOCK_4XX : 0);
        // Alerting only, never a reason to block on its own: VPNs, travelers and real growth into a new
        // market all look like "unexpected country" without being an attack.
        const country = visitorCountry(c.req.raw);
        console.warn(
          JSON.stringify({
            evt: 'security.probe_burst',
            kind,
            count,
            sender: key,
            blocked_ms: blockedMs,
            route: c.req.routePath || 'unmatched',
            method: c.req.method,
            ...(country ? { country } : {}),
          }),
        );
        Promise.resolve(notifyAdmins({ kind, count, sender: key, blockedMs, country })).catch(() => {});
      }
    } catch {
      // Never let the guard break a response.
    }
  };
}
