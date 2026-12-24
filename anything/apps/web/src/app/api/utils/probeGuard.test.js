import { describe, it, expect, vi } from 'vitest';
import { Hono } from 'hono';
import {
  ALERT_4XX,
  ALERT_5XX,
  BLOCK_4XX,
  BLOCK_BASE_MS,
  BLOCK_MAX_MS,
  STRIKE_RESET_MS,
  WINDOW_MS,
  createProbeTracker,
  isExemptPath,
  probeGuard,
} from './probeGuard.js';

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms) => (t += ms) };
}

describe('createProbeTracker', () => {
  it('alerts once per burst of client errors and ignores successes, 429 and 413', () => {
    const c = clock();
    const tr = createProbeTracker({ now: c.now });
    for (let i = 0; i < 500; i += 1) expect(tr.record('a', 200).alert).toBeNull();
    for (const s of [429, 413, 302]) expect(tr.record('a', s).alert).toBeNull();
    const alerts = [];
    for (let i = 0; i < ALERT_4XX + 20; i += 1) alerts.push(tr.record('a', 404).alert);
    expect(alerts.filter(Boolean)).toEqual(['4xx']);
    expect(alerts.indexOf('4xx')).toBe(ALERT_4XX - 1);
  });

  it('alerts on bursts of server errors', () => {
    const tr = createProbeTracker({ now: clock().now });
    const alerts = [];
    for (let i = 0; i < ALERT_5XX; i += 1) alerts.push(tr.record('a', 500).alert);
    expect(alerts.at(-1)).toBe('5xx');
  });

  it('a slow trickle never alerts or blocks', () => {
    const c = clock();
    const tr = createProbeTracker({ now: c.now });
    for (let i = 0; i < 2000; i += 1) {
      const r = tr.record('a', 404);
      expect(r.alert).toBeNull();
      expect(r.blockedMs).toBe(0);
      c.advance(WINDOW_MS / (ALERT_4XX / 2));
    }
  });

  it('blocks with a growing time on each repeat, capped, and forgets after a clean hour', () => {
    const c = clock();
    const tr = createProbeTracker({ now: c.now });
    const burst = () => {
      let blocked = 0;
      for (let i = 0; i < BLOCK_4XX; i += 1) blocked = tr.record('a', 403).blockedMs || blocked;
      return blocked;
    };
    const seen = [];
    for (let i = 0; i < 8; i += 1) {
      const ms = burst();
      seen.push(ms);
      expect(tr.blockedFor('a')).toBe(ms);
      c.advance(ms + 1);
      expect(tr.blockedFor('a')).toBe(0);
    }
    expect(seen.slice(0, 4)).toEqual([BLOCK_BASE_MS, BLOCK_BASE_MS * 2, BLOCK_BASE_MS * 4, BLOCK_BASE_MS * 8]);
    expect(Math.max(...seen)).toBe(BLOCK_MAX_MS);
    c.advance(STRIKE_RESET_MS + 1);
    expect(burst()).toBe(BLOCK_BASE_MS);
  });

  it('keeps senders apart', () => {
    const tr = createProbeTracker({ now: clock().now });
    for (let i = 0; i < BLOCK_4XX; i += 1) tr.record('a', 404);
    expect(tr.blockedFor('a')).toBeGreaterThan(0);
    expect(tr.blockedFor('b')).toBe(0);
  });
});

describe('isExemptPath', () => {
  it('exempts health and internal cron routes only', () => {
    expect(isExemptPath('/api/health')).toBe(true);
    expect(isExemptPath('/api/health/deep')).toBe(true);
    expect(isExemptPath('/api/internal/grafana-alert')).toBe(true);
    expect(isExemptPath('/api/healthy-pets')).toBe(false);
    expect(isExemptPath('/api/pets/1')).toBe(false);
  });
});

describe('probeGuard middleware', () => {
  const build = (notifyAdmins) => {
    const app = new Hono();
    app.use('/api/*', probeGuard({ tracker: createProbeTracker(), notifyAdmins }));
    app.get('/api/pets/:id', (c) => (c.req.param('id') === '1' ? c.json({ id: 1 }) : c.json({ error: 'Pet not found' }, 404)));
    app.get('/api/health', (c) => c.json({ error: 'down' }, 503));
    return app;
  };
  const from = (ip) => ({ headers: { 'x-real-ip': ip } });

  it('blocks an id-guessing sender with 429 + Retry-After, alerts admins, and leaves other senders alone', async () => {
    const notify = vi.fn(async () => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const app = build(notify);
    for (let i = 2; i < BLOCK_4XX + 2; i += 1) await app.request(`/api/pets/${i}`, from('198.51.100.7'));
    const blocked = await app.request('/api/pets/1', from('198.51.100.7'));
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await blocked.json()).code).toBe('rate_limited');
    expect((await app.request('/api/pets/1', from('198.51.100.8'))).status).toBe(200);
    expect(notify).toHaveBeenCalled();
    const logged = warn.mock.calls.flat().join(' ');
    expect(logged).toContain('security.probe_burst');
    expect(logged).not.toContain('198.51.100.7');
    warn.mockRestore();
  });

  it('includes the Cloudflare-seen country on an alert, but never invents one for a direct caller', async () => {
    const notify = vi.fn(async () => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const app = build(notify);
    const cfFrom = (ip, country) => ({ headers: { 'x-real-ip': '172.64.10.20', 'cf-connecting-ip': ip, 'cf-ipcountry': country } });
    for (let i = 2; i < BLOCK_4XX + 2; i += 1) await app.request(`/api/pets/${i}`, cfFrom('198.51.100.20', 'hk'));
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ country: 'HK' }));
    expect(warn.mock.calls.flat().join(' ')).toContain('"country":"HK"');

    notify.mockClear();
    for (let i = 2; i < BLOCK_4XX + 2; i += 1) await app.request(`/api/pets/${i}`, from('198.51.100.21'));
    expect(notify).toHaveBeenCalledWith(expect.not.objectContaining({ country: expect.anything() }));
    warn.mockRestore();
  });

  it('never counts or blocks health checks', async () => {
    const notify = vi.fn();
    const app = build(notify);
    for (let i = 0; i < BLOCK_4XX + ALERT_5XX; i += 1) await app.request('/api/health', from('198.51.100.9'));
    expect((await app.request('/api/health', from('198.51.100.9'))).status).toBe(503);
    expect(notify).not.toHaveBeenCalled();
  });
});
