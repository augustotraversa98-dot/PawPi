// Product analytics tally (0196 product_daily) for the admin console's Product tab.
//
// The ingest route stays free of the database: each ACCEPTED client event is only added to an in-memory tally here
// (a Map, a few hundred keys a minute), and a timer writes the tally in ONE call to app_record_product() about once a
// minute. A failed write is dropped (anonymous counts, never worth a retry storm); before migration 0196 the writer is
// switched off for 10 minutes at a time. Nothing here can throw into the request.
//
// ANONYMOUS: the key is event × a × b × platform × app version, where a and b are registry values (screen route
// template, tap target, funnel step, duration bucket ...). Never an install id, session id, account, text or place.

const FLUSH_MS = 60_000;
const MAX_KEYS = 5_000; // a burst beyond this waits for the next minute (counted as dropped)
const MISSING_BACKOFF_MS = 10 * 60_000;

/** event + props -> [a, b] for the events the Product tab uses, or null to skip. Pure. */
export function productKey(name, props = {}) {
  switch (name) {
    case 'session_start':
      return [props.cold ? 'cold' : 'warm', ''];
    case 'session_end':
      return [props.last_screen ?? 'none', props.duration_s_bucket ?? ''];
    case 'screen_view':
      return [props.screen, ''];
    case 'screen_time':
      return [props.screen, props.duration_s_bucket];
    case 'screen_flow':
      return [props.from, props.to];
    case 'tap':
      return [props.screen, props.target];
    case 'funnel_step':
      return [props.funnel, props.step];
    case 'form_step':
      return [props.form, `${props.step}.${props.action}`];
    case 'error':
      return [props.screen, props.kind];
    case 'perf_screen_ready':
      return [props.screen, props.ms_bucket];
    case 'feature_used':
      return [props.feature, ''];
    case 'nav_unexpected_redirect':
      return [props.from, props.to];
    default:
      return null;
  }
}

const SEP = '\u0001';

export function createProductCounts({ write, now = () => Date.now(), setTimer = setInterval, flushMs = FLUSH_MS } = {}) {
  let tally = new Map();
  let offUntil = 0;
  let timer = null;
  let flushing = false;

  async function flush() {
    if (flushing || tally.size === 0) return 0;
    if (now() < offUntil) {
      tally = new Map();
      return 0;
    }
    flushing = true;
    const batch = tally;
    tally = new Map();
    try {
      const rows = [];
      for (const [key, n] of batch) {
        const [event, a, b, platform, app_version] = key.split(SEP);
        rows.push({ event, a, b, platform, app_version, n });
      }
      await write(rows);
      return rows.length;
    } catch (error) {
      // 42883 / 42P01: migration 0196 is not applied yet. Anything else: drop this minute's tally.
      if (error?.code === '42883' || error?.code === '42P01') offUntil = now() + MISSING_BACKOFF_MS;
      return 0;
    } finally {
      flushing = false;
    }
  }

  return {
    /** Add one accepted event (validated by ingestSchema) with its envelope. Never throws. */
    add(event, envelope) {
      try {
        if (now() < offUntil) return;
        const ab = productKey(event?.name, event?.props);
        if (!ab || typeof ab[0] !== 'string' || typeof ab[1] !== 'string') return;
        const key = [event.name, ab[0], ab[1], envelope?.platform ?? 'unknown', envelope?.app_version ?? 'unknown'].join(SEP);
        if (!tally.has(key) && tally.size >= MAX_KEYS) return;
        tally.set(key, (tally.get(key) ?? 0) + 1);
        if (!timer && setTimer) {
          timer = setTimer(() => void flush(), flushMs);
          timer?.unref?.();
        }
      } catch {
        // never throws
      }
    },
    flush,
    size: () => tally.size,
  };
}
