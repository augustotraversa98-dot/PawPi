// Drop-in replacement for `fetch(ANTHROPIC_URL, init)` that also sends the call's METADATA to PostHog AI observability
// (model, tokens, latency, HTTP status). It never reads or forwards the prompt or the answer: the request body is
// only parsed for its `model` field, and the response is read from a CLONE for `usage` / `stop_reason`, off the
// caller's path. Without POSTHOG_PROJECT_TOKEN it is exactly `fetch`.

import { posthog as defaultShipper, aiGenerationEvent } from './posthog.js';

function modelOf(init) {
  try {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    return typeof body?.model === 'string' ? body.model : undefined;
  } catch {
    return undefined;
  }
}

/**
 * @param {string} feature  stable key for the PawPi feature making the call, e.g. "smart_entry_parse"
 * @param {string} url
 * @param {RequestInit} init
 * @param {{fetchImpl?: typeof fetch, shipper?: {capture: Function}, now?: () => number}} [opts]
 */
export async function anthropicFetch(feature, url, init, opts = {}) {
  const fetchImpl = opts.fetchImpl ?? ((...a) => globalThis.fetch(...a));
  const shipper = opts.shipper ?? defaultShipper;
  const now = opts.now ?? (() => performance.now());
  const started = now();
  let res;
  try {
    res = await fetchImpl(url, init);
  } catch (error) {
    try {
      shipper.capture(aiGenerationEvent({ feature, model: modelOf(init), status: 0, latencyMs: now() - started }));
    } catch {}
    throw error;
  }
  try {
    const latencyMs = now() - started;
    const model = modelOf(init);
    const status = res?.status ?? 0;
    const isStream = /event-stream/i.test(res?.headers?.get?.('content-type') || '');
    if (res?.ok && !isStream && typeof res.clone === 'function') {
      res
        .clone()
        .json()
        .then(
          (data) =>
            shipper.capture(
              aiGenerationEvent({ feature, model: data?.model || model, status, latencyMs, usage: data?.usage, stopReason: data?.stop_reason }),
            ),
          () => shipper.capture(aiGenerationEvent({ feature, model, status, latencyMs })),
        )
        .catch(() => {});
    } else {
      shipper.capture(aiGenerationEvent({ feature, model, status, latencyMs }));
    }
  } catch {}
  return res;
}
