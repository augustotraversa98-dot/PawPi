import { describe, it, expect } from 'vitest';
import { buildProductInsights, medianBucket } from './productInsights.js';

const ROWS = [
  { event: 'session_start', a: 'cold', b: '', events: 80 },
  { event: 'session_start', a: 'warm', b: '', events: 20 },
  { event: 'session_end', a: '/services', b: 'lt60', events: 30 },
  { event: 'session_end', a: '/health', b: 'lt300', events: 10 },
  { event: 'session_end', a: 'none', b: 'lt10', events: 5 },
  { event: 'screen_view', a: '/services', b: '', events: 60 },
  { event: 'screen_view', a: '/health', b: '', events: 40 },
  { event: 'screen_time', a: '/services', b: 'lt10', events: 50 },
  { event: 'screen_time', a: '/services', b: 'lt60', events: 10 },
  { event: 'screen_flow', a: '/', b: '/services', events: 30 },
  { event: 'screen_flow', a: '/', b: '/health', events: 10 },
  { event: 'tap', a: '/services', b: 'provider_card', events: 25 },
  { event: 'funnel_step', a: 'services', b: 'services_tab', events: 100 },
  { event: 'funnel_step', a: 'services', b: 'discover_view', events: 70 },
  { event: 'funnel_step', a: 'services', b: 'provider_view', events: 20 },
  { event: 'funnel_step', a: 'services', b: 'booking_start', events: 10 },
  { event: 'form_step', a: 'post', b: 'photo.view', events: 10 },
  { event: 'form_step', a: 'post', b: 'photo.abandon', events: 4 },
  { event: 'error', a: '/services', b: 'network', events: 3 },
  { event: 'perf_screen_ready', a: '/services', b: 'lt1000', events: 6 },
  { event: 'perf_screen_ready', a: '/services', b: 'lt10000', events: 2 },
  { event: 'perf_screen_ready', a: '/services', b: 'gte10000', events: 2 },
  { event: 'feature_used', a: 'voice_log', b: '', events: 9 },
  { event: 'nav_unexpected_redirect', a: '/services', b: '/onboarding', events: 1 },
  { event: 'made_up', a: 'x', b: 'y', events: 99 },
];

describe('buildProductInsights', () => {
  const p = buildProductInsights(ROWS);

  it('sessions: total, cold/warm, typical length', () => {
    expect(p.sessions).toMatchObject({ total: 100, cold: 80, warm: 20, backgrounded: 45, medianLength: 'lt60' });
  });

  it('funnels in registry order with drop-offs and the bottleneck', () => {
    const services = p.funnels.find((f) => f.name === 'services');
    expect(services.steps.map((s) => s.count)).toEqual([100, 70, 20, 10, 0]);
    expect(services.steps[2]).toMatchObject({ fromPrevious: 28.6, fromFirst: 20, lost: 50 });
    expect(services.bottleneck).toBe('provider_view');
    expect(p.funnels.find((f) => f.name === 'activation').bottleneck).toBeNull();
  });

  it('exit screens (never "none") with share; screens with exit rate, typical time and slow share', () => {
    expect(p.exits).toEqual([
      { screen: '/services', count: 30, share: 75 },
      { screen: '/health', count: 10, share: 25 },
    ]);
    const services = p.screens.find((s) => s.screen === '/services');
    expect(services).toMatchObject({ views: 60, exits: 30, exitRate: 50, medianTime: 'lt10', errors: 3, taps: 25, slowShare: 40 });
  });

  it('paths with the share of the first screen; forms with abandon rate; errors, features, redirects', () => {
    expect(p.flows[0]).toEqual({ from: '/', to: '/services', count: 30, shareOfFrom: 75 });
    expect(p.forms[0]).toMatchObject({ form: 'post', step: 'photo', view: 10, abandon: 4, abandonRate: 40 });
    expect(p.errors[0]).toEqual({ screen: '/services', kind: 'network', count: 3 });
    expect(p.features[0]).toEqual({ feature: 'voice_log', count: 9 });
    expect(p.redirects).toEqual([{ from: '/services', to: '/onboarding', count: 1 }]);
  });

  it('no rows: hasData false and empty sections, never a sample number', () => {
    const e = buildProductInsights([]);
    expect(e.hasData).toBe(false);
    expect(e.sessions.total).toBe(0);
    expect(e.exits).toEqual([]);
    expect(e.funnels.every((f) => f.steps.every((s) => s.count === 0 && (s.fromPrevious === null)))).toBe(true);
  });

  it('medianBucket finds the middle bucket', () => {
    expect(medianBucket({ a: 1, b: 1, c: 10 }, ['a', 'b', 'c'])).toBe('c');
    expect(medianBucket({}, ['a'])).toBeNull();
  });
});
