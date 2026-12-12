import { describe, it, expect, vi } from 'vitest';
import { Hono } from 'hono';
import {
  AUTH_THROTTLE_ERROR,
  AUTH_THROTTLE_LIMITS,
  authAccountSubject,
  authThrottle,
  readAttemptEmail,
  throttleChecks,
  throttleKindForPath,
} from './authThrottle.js';
import { ACCOUNT_COPY } from '../../../lib/account/copy.js';

const ENV = { AUTH_SECRET: 'test-secret' };

function buildApp(hit, seenBodies = []) {
  const app = new Hono();
  app.use('/api/auth/callback/*', authThrottle({ hit, env: ENV }));
  // Stand-in for the Auth.js handler: proves the body is still readable after the throttle peeked at it.
  app.post('/api/auth/callback/:provider', async (c) => {
    seenBodies.push(await c.req.text());
    return c.json({ url: 'https://pawpi.test/provider' });
  });
  app.get('/api/auth/callback/:provider', (c) => c.json({ ok: true }));
  return app;
}

const post = (app, path, { email = 'Owner@Example.com', password = 'x', headers = {} } = {}) =>
  app.request(path, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-auth-return-redirect': '1',
      'x-real-ip': '203.0.113.9',
      host: 'www.pawpi.test',
      'x-forwarded-proto': 'https',
      ...headers,
    },
    body: new URLSearchParams({ email, password, csrfToken: 't' }).toString(),
  });

describe('throttleKindForPath', () => {
  it('guards only the two credentials callbacks', () => {
    expect(throttleKindForPath('/api/auth/callback/credentials-signin')).toBe('signin');
    expect(throttleKindForPath('/api/auth/callback/credentials-signup/')).toBe('signup');
    expect(throttleKindForPath('/API/AUTH/CALLBACK/CREDENTIALS-SIGNIN')).toBe('signin');
    expect(throttleKindForPath('/api/auth/callback/google')).toBeNull();
    expect(throttleKindForPath('/api/auth/callback/apple-native')).toBeNull();
  });
});

describe('authAccountSubject', () => {
  it('is the same for any casing/spacing of one address and never contains it', () => {
    const a = authAccountSubject('Owner@Example.com', 's');
    expect(a).toBe(authAccountSubject('  owner@example.com ', 's'));
    expect(a).not.toContain('owner');
    expect(a).toMatch(/^ae:[0-9a-f]{32}$/);
  });
  it('depends on the secret and ignores junk', () => {
    expect(authAccountSubject('a@b.c', 's1')).not.toBe(authAccountSubject('a@b.c', 's2'));
    expect(authAccountSubject(null, 's')).toBeNull();
    expect(authAccountSubject('', 's')).toBeNull();
    expect(authAccountSubject(`${'a'.repeat(400)}@b.c`, 's')).toBeNull();
  });
});

describe('throttleChecks', () => {
  it('counts every sender tier and every account tier', () => {
    const checks = throttleChecks('signin', { sender: 'ip:x', account: 'ae:y' });
    expect(checks).toHaveLength(
      AUTH_THROTTLE_LIMITS.signin.sender.length + AUTH_THROTTLE_LIMITS.signin.account.length,
    );
    expect(checks.filter((c) => c.subject === 'ip:x').map((c) => c.windowSeconds)).toEqual([300, 3600, 86400]);
  });
  it('windows grow and the account limit is stricter than the sender limit (progressive backoff)', () => {
    for (const kind of ['signin', 'signup']) {
      const { sender, account } = AUTH_THROTTLE_LIMITS[kind];
      for (const tiers of [sender, account]) {
        for (let i = 1; i < tiers.length; i += 1) {
          expect(tiers[i].windowSeconds).toBeGreaterThan(tiers[i - 1].windowSeconds);
          expect(tiers[i].limit).toBeGreaterThan(tiers[i - 1].limit);
        }
      }
      expect(account[0].limit).toBeLessThanOrEqual(sender[0].limit);
    }
  });
  it('skips a subject it cannot know', () => {
    expect(throttleChecks('signin', { sender: null, account: null })).toEqual([]);
    expect(throttleChecks('nope', { sender: 'ip:x', account: 'ae:y' })).toEqual([]);
  });
});

describe('authThrottle middleware', () => {
  it('lets an allowed attempt through with its body intact, keyed on sender and hashed account', async () => {
    const hit = vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0 }));
    const bodies = [];
    const res = await post(buildApp(hit, bodies), '/api/auth/callback/credentials-signin');
    expect(res.status).toBe(200);
    expect(bodies[0]).toContain('email=Owner%40Example.com');
    const subjects = new Set(hit.mock.calls[0][0].map((c) => c.subject));
    expect([...subjects].some((s) => s.startsWith('ip:'))).toBe(true);
    expect(subjects.has(authAccountSubject('owner@example.com', ENV.AUTH_SECRET))).toBe(true);
    expect([...subjects].join()).not.toContain('example.com');
  });

  it('blocks an over-limit attempt before the password check, in the Auth.js { url } shape', async () => {
    const hit = vi.fn(async () => ({ allowed: false, retryAfterSeconds: 420 }));
    const bodies = [];
    const res = await post(buildApp(hit, bodies), '/api/auth/callback/credentials-signin');
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('420');
    const body = await res.json();
    expect(body.url).toBe(`https://www.pawpi.test/account/signin?error=${AUTH_THROTTLE_ERROR}`);
    expect(body.code).toBe('rate_limited');
    expect(body.retry_after_seconds).toBe(420);
    expect(bodies).toHaveLength(0);
  });

  it('answers the same for a known and an unknown email (no account oracle)', async () => {
    const hit = vi.fn(async () => ({ allowed: false, retryAfterSeconds: 60 }));
    const app = buildApp(hit);
    const a = await (await post(app, '/api/auth/callback/credentials-signin', { email: 'real@pawpi.test' })).json();
    const b = await (await post(app, '/api/auth/callback/credentials-signin', { email: 'nobody@pawpi.test' })).json();
    expect(a).toEqual(b);
  });

  it('redirects a plain form post', async () => {
    const hit = vi.fn(async () => ({ allowed: false, retryAfterSeconds: 60 }));
    const res = await post(buildApp(hit), '/api/auth/callback/credentials-signup', {
      headers: { 'x-auth-return-redirect': '' },
    });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toContain(`error=${AUTH_THROTTLE_ERROR}`);
  });

  it('never touches social callbacks or GETs', async () => {
    const hit = vi.fn(async () => ({ allowed: false, retryAfterSeconds: 60 }));
    const app = buildApp(hit);
    expect((await post(app, '/api/auth/callback/google')).status).toBe(200);
    expect((await app.request('/api/auth/callback/credentials-signin')).status).toBe(200);
    expect(hit).not.toHaveBeenCalled();
  });

  it('keys a JSON attempt on the account too (Auth.js accepts JSON bodies)', async () => {
    const hit = vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0 }));
    const bodies = [];
    const res = await buildApp(hit, bodies).request('/api/auth/callback/credentials-signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-auth-return-redirect': '1', 'x-real-ip': '203.0.113.9' },
      body: JSON.stringify({ email: ' Owner@Example.com ', password: 'x', csrfToken: 't' }),
    });
    expect(res.status).toBe(200);
    expect(JSON.parse(bodies[0]).email).toBe(' Owner@Example.com ');
    const subjects = new Set(hit.mock.calls[0][0].map((c) => c.subject));
    expect(subjects.has(authAccountSubject('owner@example.com', ENV.AUTH_SECRET))).toBe(true);
  });

  it('still counts an attempt whose email is not one plain string against an account bucket', async () => {
    const hit = vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0 }));
    const app = buildApp(hit);
    await app.request('/api/auth/callback/credentials-signin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.9' },
      body: JSON.stringify({ email: ['a@b.c'], password: 'x' }),
    });
    await app.request('/api/auth/callback/credentials-signin', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-real-ip': '203.0.113.9' },
      body: 'email=decoy%40x.y&email=victim%40x.y&password=x',
    });
    for (const call of hit.mock.calls) {
      expect(call[0].some((c) => c.subject === 'ae:unreadable')).toBe(true);
    }
  });

  it('fails open when the counter throws', async () => {
    const { authThrottle: fresh } = await import('./authThrottle.js');
    const app = new Hono();
    // No hit override: the default imports ./sql.js, which has no database here and must not block the attempt.
    app.use('/api/auth/callback/*', fresh({ env: ENV }));
    app.post('/api/auth/callback/:p', (c) => c.json({ ok: true }));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await post(app, '/api/auth/callback/credentials-signin');
    spy.mockRestore();
    expect(res.status).toBe(200);
  });
});

describe('copy', () => {
  it('has the throttled message in English and Spanish on both pages', () => {
    for (const lang of ['en', 'es']) {
      expect(ACCOUNT_COPY[lang].signin.errors[AUTH_THROTTLE_ERROR]).toBeTruthy();
      expect(ACCOUNT_COPY[lang].signup.errors[AUTH_THROTTLE_ERROR]).toBeTruthy();
    }
  });
});

describe('readAttemptEmail', () => {
  const req = (type, body) => new Request('https://x.test/', { method: 'POST', headers: { 'content-type': type }, body });
  it('reads form and JSON bodies the way Auth.js does', async () => {
    expect(await readAttemptEmail(req('application/x-www-form-urlencoded', 'email=a%40b.c'))).toBe('a@b.c');
    expect(await readAttemptEmail(req('application/json; charset=utf-8', '{"email":"a@b.c"}'))).toBe('a@b.c');
  });
  it('returns null for no email or a body it cannot parse', async () => {
    expect(await readAttemptEmail(req('application/json', '{"password":"x"}'))).toBeNull();
    expect(await readAttemptEmail(req('application/json', 'not json'))).toBeNull();
    expect(await readAttemptEmail(req('application/x-www-form-urlencoded', 'password=x'))).toBeNull();
  });
});
