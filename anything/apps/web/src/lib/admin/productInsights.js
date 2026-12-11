// Turns the Product counters (0196 app_admin_product: summed event × a × b over a period) into the sections of the admin
// console's Product tab. PURE: no database, no clock. Numbers only; every label is a registry value.
//
// Counts are EVENTS, not people: telemetry is anonymous (no account), so "reached step 3" means "step 3 was sent that many
// times". Funnel steps are sent once per install by the app (trackFunnel), so funnels read close to people.

import { FUNNELS, DURATION_S_BUCKETS, MS_BUCKETS } from '@/lib/telemetry/registry.js';

const SLOW_MS = new Set(['lt10000', 'gte10000']); // a screen that took 3 s or more to be ready

const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

// The bucket in which the middle event falls (a median over buckets).
export function medianBucket(counts, order) {
  const total = order.reduce((s, k) => s + (counts[k] ?? 0), 0);
  if (total === 0) return null;
  let seen = 0;
  for (const k of order) {
    seen += counts[k] ?? 0;
    if (seen * 2 >= total) return k;
  }
  return order[order.length - 1];
}

const top = (list, n) => list.slice(0, n);

export function buildProductInsights(rows = []) {
  const by = new Map(); // event -> [{ a, b, n }]
  for (const r of rows) {
    const n = Number(r.events) || 0;
    if (n <= 0 || typeof r.event !== 'string') continue;
    if (!by.has(r.event)) by.set(r.event, []);
    by.get(r.event).push({ a: String(r.a ?? ''), b: String(r.b ?? ''), n });
  }
  const of = (event) => by.get(event) ?? [];
  const sum = (list) => list.reduce((s, x) => s + x.n, 0);

  // ── sessions
  const starts = of('session_start');
  const ends = of('session_end');
  const sessionLength = Object.fromEntries(DURATION_S_BUCKETS.map((k) => [k, 0]));
  for (const e of ends) if (e.b in sessionLength) sessionLength[e.b] += e.n;
  const sessions = {
    total: sum(starts),
    cold: sum(starts.filter((s) => s.a === 'cold')),
    warm: sum(starts.filter((s) => s.a === 'warm')),
    backgrounded: sum(ends),
    length: sessionLength,
    medianLength: medianBucket(sessionLength, DURATION_S_BUCKETS),
  };

  // ── funnels (registry order), with the drop between each step
  const steps = new Map(of('funnel_step').map((x) => [`${x.a}\u0001${x.b}`, x.n]));
  const funnels = Object.entries(FUNNELS).map(([name, list]) => {
    const counts = list.map((step) => steps.get(`${name}\u0001${step}`) ?? 0);
    const first = counts[0] ?? 0;
    return {
      name,
      steps: list.map((step, i) => ({
        step,
        count: counts[i],
        fromPrevious: i === 0 ? null : pct(counts[i], counts[i - 1]),
        fromFirst: i === 0 ? null : pct(counts[i], first),
        lost: i === 0 ? 0 : Math.max(0, counts[i - 1] - counts[i]),
      })),
      // The step that loses the most people: the bottleneck.
      bottleneck: list
        .map((step, i) => ({ step, lost: i === 0 ? 0 : Math.max(0, counts[i - 1] - counts[i]) }))
        .filter((s) => s.lost > 0)
        .sort((x, y) => y.lost - x.lost)[0]?.step ?? null,
    };
  });

  // ── screens: views, time, exits, errors, slowness, taps
  const screens = new Map();
  const screen = (name) => {
    if (!screens.has(name)) {
      screens.set(name, {
        screen: name,
        views: 0,
        exits: 0,
        errors: 0,
        taps: 0,
        time: Object.fromEntries(DURATION_S_BUCKETS.map((k) => [k, 0])),
        ready: Object.fromEntries(MS_BUCKETS.map((k) => [k, 0])),
      });
    }
    return screens.get(name);
  };
  for (const x of of('screen_view')) screen(x.a).views += x.n;
  for (const x of of('screen_time')) if (x.b in screen(x.a).time) screen(x.a).time[x.b] += x.n;
  for (const x of ends) if (x.a && x.a !== 'none') screen(x.a).exits += x.n;
  for (const x of of('error')) screen(x.a).errors += x.n;
  for (const x of of('tap')) screen(x.a).taps += x.n;
  for (const x of of('perf_screen_ready')) if (x.b in screen(x.a).ready) screen(x.a).ready[x.b] += x.n;
  const screenList = [...screens.values()]
    .map((s) => {
      const readyTotal = MS_BUCKETS.reduce((t, k) => t + s.ready[k], 0);
      const slow = [...SLOW_MS].reduce((t, k) => t + s.ready[k], 0);
      return {
        screen: s.screen,
        views: s.views,
        medianTime: medianBucket(s.time, DURATION_S_BUCKETS),
        time: s.time,
        exits: s.exits,
        exitRate: pct(s.exits, s.views),
        errors: s.errors,
        taps: s.taps,
        slowShare: pct(slow, readyTotal),
        medianReady: medianBucket(s.ready, MS_BUCKETS),
      };
    })
    .sort((x, y) => y.views - x.views || x.screen.localeCompare(y.screen));

  // ── exits: where people leave the app
  const exitTotal = sum(ends.filter((e) => e.a && e.a !== 'none'));
  const exitMap = new Map();
  for (const e of ends) if (e.a && e.a !== 'none') exitMap.set(e.a, (exitMap.get(e.a) ?? 0) + e.n);
  const exits = top(
    [...exitMap.entries()].map(([s, n]) => ({ screen: s, count: n, share: pct(n, exitTotal) })).sort((x, y) => y.count - x.count),
    20,
  );

  // ── paths between screens
  const flowTotal = new Map();
  for (const f of of('screen_flow')) flowTotal.set(f.a, (flowTotal.get(f.a) ?? 0) + f.n);
  const flows = top(
    of('screen_flow')
      .map((f) => ({ from: f.a, to: f.b, count: f.n, shareOfFrom: pct(f.n, flowTotal.get(f.a) ?? 0) }))
      .sort((x, y) => y.count - x.count),
    40,
  );

  // ── taps, features, forms, errors, unexpected redirects
  const taps = top(
    of('tap')
      .map((t) => ({ screen: t.a, target: t.b, count: t.n }))
      .sort((x, y) => y.count - x.count),
    30,
  );
  const features = top(
    of('feature_used')
      .map((f) => ({ feature: f.a, count: f.n }))
      .sort((x, y) => y.count - x.count),
    30,
  );
  const formMap = new Map();
  for (const f of of('form_step')) {
    const dot = f.b.lastIndexOf('.');
    const step = dot > 0 ? f.b.slice(0, dot) : f.b;
    const action = dot > 0 ? f.b.slice(dot + 1) : '';
    const key = `${f.a}\u0001${step}`;
    if (!formMap.has(key)) formMap.set(key, { form: f.a, step, view: 0, complete: 0, abandon: 0, error: 0 });
    const row = formMap.get(key);
    if (action in row) row[action] += f.n;
  }
  const forms = [...formMap.values()]
    .map((f) => ({ ...f, abandonRate: pct(f.abandon, f.view) }))
    .sort((x, y) => y.abandon - x.abandon || y.view - x.view);
  const errors = top(
    of('error')
      .map((e) => ({ screen: e.a, kind: e.b, count: e.n }))
      .sort((x, y) => y.count - x.count),
    30,
  );
  const redirects = of('nav_unexpected_redirect')
    .map((r) => ({ from: r.a, to: r.b, count: r.n }))
    .sort((x, y) => y.count - x.count);

  return {
    hasData: rows.length > 0,
    sessions,
    funnels,
    screens: screenList,
    exits,
    flows,
    taps,
    features,
    forms,
    errors,
    redirects,
  };
}
