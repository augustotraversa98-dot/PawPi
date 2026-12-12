import {
  syncPosthog,
  readPosthogConfig,
  capturePosthogException,
  getFeatureFlag,
  POSTHOG_OPTIONS,
  __setPosthogLoaderForTests,
  __posthogClientForTests,
} from './posthogBridge';
import { makeHarness, flushPromises } from './testKit';

const PH = { token: 'phc_abcdefghijklmnop', host: 'https://eu.i.posthog.com' };

function fakeSdk() {
  const made = [];
  class FakePostHog {
    constructor(token, options) {
      this.token = token;
      this.options = options;
      this.optedOut = false;
      this.calls = [];
      made.push(this);
    }
    async optOut() {
      this.optedOut = true;
      this.calls.push('optOut');
    }
    async optIn() {
      this.optedOut = false;
      this.calls.push('optIn');
    }
    reset() {
      this.calls.push('reset');
    }
    captureException(e, p) {
      this.calls.push(['captureException', e?.message, p]);
    }
    getFeatureFlag(k) {
      return k === 'on' ? true : undefined;
    }
  }
  return { FakePostHog, made };
}

describe('posthogBridge', () => {
  afterEach(() => __setPosthogLoaderForTests(null));

  it('validates the server block', () => {
    expect(readPosthogConfig(PH)).toEqual(PH);
    expect(readPosthogConfig({ token: 'nope', host: PH.host })).toBeNull();
    expect(readPosthogConfig({ token: PH.token, host: 'http://eu.i.posthog.com' })).toBeNull();
    expect(readPosthogConfig(null)).toBeNull();
  });

  it('privacy options stay strict', () => {
    expect(POSTHOG_OPTIONS.personProfiles).toBe('never');
    expect(POSTHOG_OPTIONS.disableGeoip).toBe(true);
    expect(POSTHOG_OPTIONS.sessionReplayConfig).toMatchObject({
      maskAllTextInputs: true,
      maskAllImages: true,
      maskAllSandboxedViews: true,
      captureLog: false,
      captureNetworkTelemetry: false,
    });
    expect(POSTHOG_OPTIONS.errorTracking.autocapture.console).toBe(false);
  });

  it('never loads the SDK while inactive or without a posthog block', async () => {
    const load = jest.fn();
    __setPosthogLoaderForTests(load);
    await syncPosthog({ active: false, posthog: PH });
    await syncPosthog({ active: true, posthog: null });
    expect(load).not.toHaveBeenCalled();
    capturePosthogException(new Error('x'));
    expect(getFeatureFlag('on')).toBeUndefined();
  });

  it('starts once, stops on opt-out, resumes on opt-in', async () => {
    const { FakePostHog, made } = fakeSdk();
    __setPosthogLoaderForTests(() => FakePostHog);
    await syncPosthog({ active: true, posthog: PH });
    await syncPosthog({ active: true, posthog: PH });
    expect(made).toHaveLength(1);
    expect(made[0].token).toBe(PH.token);
    expect(made[0].options).toMatchObject({ host: PH.host, personProfiles: 'never' });
    capturePosthogException(new Error('boom'), { source: 'error_boundary' });
    expect(getFeatureFlag('on')).toBe(true);
    await syncPosthog({ active: false });
    expect(made[0].calls).toEqual([['captureException', 'boom', { source: 'error_boundary' }], 'optOut', 'reset']);
    capturePosthogException(new Error('after'));
    expect(made[0].calls).toHaveLength(3);
    await syncPosthog({ active: true, posthog: PH });
    expect(made[0].calls.at(-1)).toBe('optIn');
    expect(__posthogClientForTests()).toBe(made[0]);
  });

  it('never throws when the SDK fails to load', async () => {
    __setPosthogLoaderForTests(() => {
      throw new Error('no native module');
    });
    await expect(syncPosthog({ active: true, posthog: PH })).resolves.toBeUndefined();
  });
});

describe('telemetry client -> analytics state', () => {
  it('reports active + posthog block after config, and inactive on opt-out', async () => {
    const states = [];
    const h = makeHarness({ config: { enabled: true, sampleRate: 1, posthog: PH }, onAnalyticsState: (s) => states.push(s) });
    await h.telemetry.start();
    await flushPromises();
    expect(states.at(-1)).toEqual({ active: true, posthog: PH });
    await h.telemetry.optOut();
    expect(states.at(-1)).toEqual({ active: false, posthog: null });
  });

  it('kill switch off => inactive', async () => {
    const states = [];
    const h = makeHarness({ config: { enabled: false, sampleRate: 1, posthog: PH }, onAnalyticsState: (s) => states.push(s) });
    await h.telemetry.start();
    await flushPromises();
    expect(states.at(-1)).toEqual({ active: false, posthog: null });
  });
});
