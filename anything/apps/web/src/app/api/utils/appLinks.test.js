// @vitest-environment node
// Android App Links for the Google sign-in hand-back (utils/appLinks.js): the https return is accepted only on our own
// origin and exact path, the token then rides in the fragment, and assetlinks.json exists only once a certificate is set.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';

const jwt = vi.hoisted(() => ({ session: null }));
vi.mock('@auth/core/jwt', () => ({
  getToken: async ({ raw }) => (jwt.session ? (raw ? 'raw.jwt.value' : jwt.session) : null),
}));

import {
  appCertFingerprints,
  appLinks,
  assetLinksDocument,
  isAllowedAuthReturn,
  authReturnSeparator,
} from './appLinks';
import { GET as returnGet } from '../auth/mobile-return/route';
import { GET as startGet } from '../auth/mobile-start/route';
import { NONCE_COOKIE } from './mobileNonce';

const FP = Array.from({ length: 32 }, (_, i) => i.toString(16).padStart(2, '0').toUpperCase()).join(':');
const HTTPS_RETURN = 'https://www.pawpi.info/app/auth-callback';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('assetlinks.json', () => {
  it('is null (so the path stays a 404) until a valid fingerprint is set', () => {
    expect(assetLinksDocument({})).toBeNull();
    expect(assetLinksDocument({ ANDROID_APP_CERT_SHA256: 'nope' })).toBeNull();
  });

  it('lists only valid fingerprints for com.pawpi.app', () => {
    expect(appCertFingerprints({ ANDROID_APP_CERT_SHA256: `${FP.toLowerCase()}, junk` })).toEqual([FP]);
    expect(assetLinksDocument({ ANDROID_APP_CERT_SHA256: FP })).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: { namespace: 'android_app', package_name: 'com.pawpi.app', sha256_cert_fingerprints: [FP] },
      },
    ]);
  });

  const app = () => {
    const h = new Hono();
    h.use('*', appLinks());
    h.get('*', (c) => c.text('next', 404));
    return h;
  };

  it('middleware: served as JSON when configured, falls through when not', async () => {
    expect((await app().request('/.well-known/assetlinks.json')).status).toBe(404);
    vi.stubEnv('ANDROID_APP_CERT_SHA256', FP);
    const res = await app().request('/.well-known/assetlinks.json');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json');
    expect((await res.json())[0].target.sha256_cert_fingerprints).toEqual([FP]);
  });

  it('middleware: the fallback page never echoes the URL and opens only com.pawpi.app', async () => {
    const res = await app().request('/app/auth-callback');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const html = await res.text();
    expect(html).toContain('package=com.pawpi.app');
    expect(html).not.toContain('token');
    expect((await app().request('/app/other')).status).toBe(404);
  });
});

describe('isAllowedAuthReturn', () => {
  it('accepts the app scheme and exactly our https App Link path', () => {
    expect(isAllowedAuthReturn('pawpi://auth-callback')).toBe(true);
    expect(isAllowedAuthReturn(HTTPS_RETURN)).toBe(true);
    vi.stubEnv('AUTH_URL', 'https://pawpi-production.up.railway.app');
    expect(isAllowedAuthReturn('https://pawpi-production.up.railway.app/app/auth-callback')).toBe(true);
  });

  it('refuses anything else (no open redirect, no token to another site)', () => {
    for (const bad of [
      'https://evil.example/app/auth-callback',
      'http://www.pawpi.info/app/auth-callback',
      'https://www.pawpi.info/app/auth-callback/x',
      'https://www.pawpi.info/app/auth-callback?x=1',
      'https://www.pawpi.info.evil.example/app/auth-callback',
      'https://user:pw@www.pawpi.info/app/auth-callback',
      'javascript:alert(1)',
      '',
      null,
    ]) {
      expect(isAllowedAuthReturn(bad)).toBe(false);
    }
  });

  it('puts the token in the fragment for https and in the query for the app scheme', () => {
    expect(authReturnSeparator(HTTPS_RETURN)).toBe('#');
    expect(authReturnSeparator('pawpi://auth-callback')).toBe('?');
    expect(authReturnSeparator('pawpi://auth-callback?x=1')).toBe('&');
  });
});

describe('the Google hand-back with the https return', () => {
  beforeEach(() => {
    jwt.session = { sub: '7', email: 'a@b.test', name: 'A' };
  });

  it('mobile-start carries it into the callback, and mobile-return hands the token back in the fragment', async () => {
    const start = await startGet(
      new Request(`https://www.pawpi.info/api/auth/mobile-start?provider=google&return=${encodeURIComponent(HTTPS_RETURN)}`),
    );
    const html = await start.text();
    const callbackUrl = JSON.parse(html.match(/var callbackUrl = ("[^"]*")/)[1]);
    expect(callbackUrl).toContain(`return=${encodeURIComponent(HTTPS_RETURN)}`);

    const cookie = start.headers.get('set-cookie').split(';')[0];
    expect(cookie.startsWith(`${NONCE_COOKIE}=`)).toBe(true);
    const res = await returnGet(new Request(`https://www.pawpi.info${callbackUrl}`, { headers: { cookie } }));
    expect(res.status).toBe(302);
    const location = res.headers.get('location');
    expect(location.startsWith(`${HTTPS_RETURN}#token=raw.jwt.value`)).toBe(true);
    expect(location).not.toContain('?');
  });

  it('a foreign https return falls back to pawpi:// (never another site)', async () => {
    const res = await returnGet(
      new Request(`https://www.pawpi.info/api/auth/mobile-return?return=${encodeURIComponent('https://evil.example/app/auth-callback')}`),
    );
    expect(res.headers.get('location').startsWith('pawpi://auth-callback?')).toBe(true);
  });
});
