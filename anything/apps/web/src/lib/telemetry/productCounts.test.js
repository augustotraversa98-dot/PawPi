import { describe, it, expect, vi } from 'vitest';
import { createProductCounts, productKey } from './productCounts.js';

const ENV = { platform: 'ios', app_version: '1.4.0' };

describe('productKey', () => {
  it('maps each Product event to two registry values', () => {
    expect(productKey('session_end', { duration_s_bucket: 'lt60', last_screen: '/health' })).toEqual(['/health', 'lt60']);
    expect(productKey('session_end', { duration_s_bucket: 'lt60' })).toEqual(['none', 'lt60']);
    expect(productKey('session_start', { cold: true })).toEqual(['cold', '']);
    expect(productKey('screen_flow', { from: '/', to: '/services' })).toEqual(['/', '/services']);
    expect(productKey('form_step', { form: 'post', step: 'photo', action: 'abandon' })).toEqual(['post', 'photo.abandon']);
    expect(productKey('api_call', { area: 'pets' })).toBeNull();
    expect(productKey('opt_out', {})).toBeNull();
  });
});

describe('createProductCounts', () => {
  it('tallies identical events into one row and writes them in one call', async () => {
    const write = vi.fn(async () => {});
    const c = createProductCounts({ write, setTimer: null });
    c.add({ name: 'screen_view', props: { screen: '/health' } }, ENV);
    c.add({ name: 'screen_view', props: { screen: '/health' } }, ENV);
    c.add({ name: 'tap', props: { screen: '/health', target: 'add_log' } }, { platform: 'android', app_version: '1.4.0' });
    expect(await c.flush()).toBe(2);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0][0]).toEqual([
      { event: 'screen_view', a: '/health', b: '', platform: 'ios', app_version: '1.4.0', n: 2 },
      { event: 'tap', a: '/health', b: 'add_log', platform: 'android', app_version: '1.4.0', n: 1 },
    ]);
    expect(c.size()).toBe(0);
    expect(await c.flush()).toBe(0); // nothing new: no call
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('before 0196 (42883) it stops writing for 10 minutes, then tries again; other errors just drop the minute', async () => {
    let t = 0;
    const write = vi.fn(async () => {
      throw Object.assign(new Error('missing'), { code: '42883' });
    });
    const c = createProductCounts({ write, setTimer: null, now: () => t });
    c.add({ name: 'screen_view', props: { screen: '/' } }, ENV);
    await c.flush();
    c.add({ name: 'screen_view', props: { screen: '/' } }, ENV);
    expect(c.size()).toBe(0); // switched off: not even tallied
    t += 11 * 60_000;
    write.mockRejectedValueOnce(new Error('timeout'));
    c.add({ name: 'screen_view', props: { screen: '/' } }, ENV);
    expect(await c.flush()).toBe(0);
    c.add({ name: 'screen_view', props: { screen: '/' } }, ENV);
    expect(c.size()).toBe(1); // a plain failure does not switch it off
  });

  it('never throws on junk and ignores events it does not use', () => {
    const c = createProductCounts({ write: async () => {}, setTimer: null });
    expect(() => c.add(null, null)).not.toThrow();
    expect(() => c.add({ name: 'screen_view', props: null }, ENV)).not.toThrow();
    c.add({ name: 'api_call', props: { area: 'pets' } }, ENV);
    expect(c.size()).toBe(0);
  });

  it('starts one unref-ed timer on the first event', () => {
    const unref = vi.fn();
    const setTimer = vi.fn(() => ({ unref }));
    const c = createProductCounts({ write: async () => {}, setTimer });
    c.add({ name: 'screen_view', props: { screen: '/' } }, ENV);
    c.add({ name: 'screen_view', props: { screen: '/more' } }, ENV);
    expect(setTimer).toHaveBeenCalledTimes(1);
    expect(unref).toHaveBeenCalledTimes(1);
  });
});
