import { describe, it, expect, vi } from 'vitest';
import { createPosthogShipper, posthogConfigFromEnv, posthogAppConfig, clientEventToPosthog, aiGenerationEvent } from './posthog.js';
import { anthropicFetch } from './anthropicFetch.js';

const CONFIG = { token: 'phc_test', url: 'https://eu.i.posthog.com/batch/' };

function make(over = {}) {
  const calls = [];
  const fetchImpl = vi.fn((url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return Promise.resolve({ ok: true, status: 200 });
  });
  const shipper = createPosthogShipper({ getConfig: () => CONFIG, fetchImpl, flushMs: 5, ...over });
  return { shipper, fetchImpl, calls };
}

describe('posthogConfigFromEnv', () => {
  it('is off without a token, or when disabled', () => {
    expect(posthogConfigFromEnv({})).toBeNull();
    expect(posthogConfigFromEnv({ POSTHOG_PROJECT_TOKEN: 'phc_x', POSTHOG_FORWARD_ENABLED: 'false' })).toBeNull();
  });
  it('defaults to EU Cloud and accepts a custom https host', () => {
    expect(posthogConfigFromEnv({ POSTHOG_PROJECT_TOKEN: ' phc_x ' })).toEqual({ token: 'phc_x', host: 'https://eu.i.posthog.com', url: 'https://eu.i.posthog.com/batch/' });
    expect(posthogConfigFromEnv({ POSTHOG_PROJECT_TOKEN: 'phc_x', POSTHOG_HOST: 'https://e.pawpi.app/' }).url).toBe('https://e.pawpi.app/batch/');
    expect(posthogConfigFromEnv({ POSTHOG_PROJECT_TOKEN: 'phc_x', POSTHOG_HOST: 'http://insecure.example' })).toBeNull();
  });
});

describe('posthogAppConfig (app SDK switch)', () => {
  it('is off unless POSTHOG_APP_ENABLED=true and a token is set', () => {
    expect(posthogAppConfig({ POSTHOG_PROJECT_TOKEN: 'phc_x' })).toBeNull();
    expect(posthogAppConfig({ POSTHOG_APP_ENABLED: 'true' })).toBeNull();
    expect(posthogAppConfig({ POSTHOG_APP_ENABLED: 'true', POSTHOG_PROJECT_TOKEN: 'phc_x' })).toEqual({ token: 'phc_x', host: 'https://eu.i.posthog.com' });
  });
});

describe('shipper', () => {
  it('is a no-op without config', () => {
    const fetchImpl = vi.fn();
    const s = createPosthogShipper({ getConfig: () => null, fetchImpl });
    expect(s.capture({ event: 'x', distinct_id: 'a' })).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('batches events anonymously, with geoip off', async () => {
    const { shipper, calls } = make();
    shipper.capture({ event: 'screen_view', distinct_id: 'install-1', properties: { screen: '/health' }, timestamp: '2026-12-12T00:00:00.000Z' });
    await shipper.flush();
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(CONFIG.url);
    expect(calls[0].body.api_key).toBe('phc_test');
    const [e] = calls[0].body.batch;
    expect(e.event).toBe('screen_view');
    expect(e.timestamp).toBe('2026-12-12T00:00:00.000Z');
    expect(e.properties).toMatchObject({ distinct_id: 'install-1', screen: '/health', $process_person_profile: false, $geoip_disable: true });
  });

  it('never throws when the network fails, and drops the oldest past the cap', async () => {
    const { shipper } = make({ fetchImpl: () => Promise.reject(new Error('down')), maxQueue: 2, maxBatch: 100 });
    for (let i = 0; i < 3; i++) shipper.capture({ event: 'e' + i, distinct_id: 'a' });
    expect(shipper.stats().dropped).toBe(1);
    await expect(shipper.flush()).resolves.toBeUndefined();
    expect(shipper.stats().failed).toBe(2);
  });
});

describe('clientEventToPosthog', () => {
  const envelope = { install_id: 'i', session_id: 's', app_version: '1.0.7', build: '30', platform: 'ios', os_major: '18', locale: 'es-AR' };
  it('keeps event order using t, and carries only envelope + allowlisted props', () => {
    const now = Date.parse('2026-12-12T12:00:00.000Z');
    const a = clientEventToPosthog({ name: 'funnel_step', t: 1000, props: { funnel: 'activation', step: 'welcome_view' } }, envelope, { receivedAt: now, maxT: 4000 });
    expect(a.timestamp).toBe('2026-12-12T11:59:57.000Z');
    expect(a.distinct_id).toBe('i');
    expect(Object.keys(a.properties).sort()).toEqual(
      ['$os', 'app_version', 'build', 'funnel', 'locale', 'os_major', 'platform', 'session_id', 'source', 'step'].sort(),
    );
  });
});

describe('aiGenerationEvent + anthropicFetch', () => {
  it('builds metadata only', () => {
    const e = aiGenerationEvent({ feature: 'f', model: 'claude-haiku-5-5', status: 200, latencyMs: 1234, usage: { input_tokens: 10, output_tokens: 5 } });
    expect(e.properties).toEqual({
      $ai_provider: 'anthropic', $ai_model: 'claude-haiku-5-5', $ai_latency: 1.234, $ai_http_status: 200, $ai_is_error: false,
      $ai_input_tokens: 10, $ai_output_tokens: 5, feature: 'f',
    });
  });

  it('returns the real response and records usage, never content', async () => {
    const captured = [];
    const shipper = { capture: (e) => captured.push(e) };
    const body = { model: 'claude-haiku-5-5', content: [{ type: 'text', text: 'SECRET ANSWER' }], usage: { input_tokens: 7, output_tokens: 3 }, stop_reason: 'end_turn' };
    const fetchImpl = async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    let t = 0;
    const res = await anthropicFetch('smart_entry_parse', 'https://api.anthropic.com/v1/messages',
      { method: 'POST', body: JSON.stringify({ model: 'claude-haiku-5-5', messages: [{ role: 'user', content: 'SECRET PROMPT' }] }) },
      { fetchImpl, shipper, now: () => (t += 500) });
    expect((await res.json()).content[0].text).toBe('SECRET ANSWER');
    await new Promise((r) => setTimeout(r, 0));
    expect(captured).toHaveLength(1);
    expect(captured[0].properties).toMatchObject({ feature: 'smart_entry_parse', $ai_input_tokens: 7, $ai_output_tokens: 3, $ai_stop_reason: 'end_turn' });
    expect(JSON.stringify(captured)).not.toMatch(/SECRET/);
  });

  it('records failures and rethrows network errors', async () => {
    const captured = [];
    const shipper = { capture: (e) => captured.push(e) };
    const res = await anthropicFetch('f', 'u', { body: '{"model":"m"}' }, { fetchImpl: async () => new Response('x', { status: 529 }), shipper });
    expect(res.status).toBe(529);
    expect(captured[0].properties).toMatchObject({ $ai_http_status: 529, $ai_is_error: true, $ai_model: 'm' });
    await expect(anthropicFetch('f', 'u', {}, { fetchImpl: async () => { throw new Error('net'); }, shipper })).rejects.toThrow('net');
    expect(captured[1].properties.$ai_http_status).toBe(0);
  });
});
