import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import { encode } from '@auth/core/jwt';
import { getContext } from 'hono/context-storage';
import { bearerFirstRequest, hasBearerToken } from './bearerFirst.js';
import { sessionGuard } from './sessionGuard.js';
import CreateAuth from '../../../__create/@auth/create.js';

// The "every Google account lands on Mango" bug (TestFlight 1.0.7 (40), Dec 2026): the phone's native cookie jar still
// held the session cookie of the account signed in earlier by email (Alex Rivera), and the app sent the new Google
// account's Bearer token next to it. @auth/core's getToken prefers the cookie, so the server answered as Alex.
// These tests use REAL signed tokens and the real getToken: a Bearer token must win over any leftover cookie.

vi.mock('hono/context-storage', () => ({ getContext: vi.fn() }));

const SECRET = 'test-secret-for-bearer-first';
const COOKIE_NAME = '__Secure-authjs.session-token';
const ALEX = { sub: '20', email: 'alex@example.com', name: 'Alex' };
const NEW_GOOGLE = { sub: '132', email: 'new@example.com', name: 'New' };

let alexToken;
let newToken;
let savedSecret;

const mint = (payload, iatSecondsAgo = 0) =>
  encode({
    token: { ...payload, iat: Math.floor(Date.now() / 1000) - iatSecondsAgo },
    secret: SECRET,
    salt: COOKIE_NAME,
  });

const request = ({ bearer, cookie }) => {
  const headers = new Headers({ 'x-forwarded-proto': 'https' });
  if (bearer) headers.set('authorization', `Bearer ${bearer}`);
  if (cookie) headers.set('cookie', `${COOKIE_NAME}=${cookie}; other=1`);
  return new Request('https://pawpi.test/api/pets', { headers });
};

const authFor = (req) => {
  getContext.mockReturnValue({ req: { raw: req, header: (name) => req.headers.get(name) ?? undefined } });
  return CreateAuth().auth();
};

beforeAll(async () => {
  savedSecret = process.env.AUTH_SECRET;
  process.env.AUTH_SECRET = SECRET;
  alexToken = await mint(ALEX, 3 * 24 * 60 * 60); // an old cookie: past the rolling-refresh threshold
  newToken = await mint(NEW_GOOGLE);
});

afterAll(() => {
  process.env.AUTH_SECRET = savedSecret;
});

describe('bearerFirstRequest', () => {
  it('drops the cookie header only when a Bearer token is present', () => {
    const both = request({ bearer: 'abc', cookie: 'xyz' });
    const out = bearerFirstRequest(both);
    expect(out.headers.get('cookie')).toBeNull();
    expect(out.headers.get('authorization')).toBe('Bearer abc');
    // the original request is untouched (the route handlers still see it as sent)
    expect(both.headers.get('cookie')).toContain(COOKIE_NAME);

    const cookieOnly = request({ cookie: 'xyz' });
    expect(bearerFirstRequest(cookieOnly)).toBe(cookieOnly);
  });

  it('only counts a non-empty Bearer header', () => {
    expect(hasBearerToken(new Headers({ authorization: 'Bearer ' }))).toBe(false);
    expect(hasBearerToken(new Headers({ authorization: 'Basic abc' }))).toBe(false);
    expect(hasBearerToken(new Headers({ authorization: 'Bearer abc' }))).toBe(true);
    expect(hasBearerToken(undefined)).toBe(false);
  });
});

describe('auth(): a Bearer token wins over a leftover session cookie', () => {
  it('acts as the Bearer account when the request also carries another account cookie', async () => {
    const session = await authFor(request({ bearer: newToken, cookie: alexToken }));
    expect(session.user.id).toBe(NEW_GOOGLE.sub);
  });

  it('still reads the cookie when there is no Bearer token (the website)', async () => {
    const session = await authFor(request({ cookie: alexToken }));
    expect(session.user.id).toBe(ALEX.sub);
  });

  it('reads the Bearer token alone as before', async () => {
    const session = await authFor(request({ bearer: newToken }));
    expect(session.user.id).toBe(NEW_GOOGLE.sub);
  });
});

describe('sessionGuard: never refreshes a leftover cookie into the app token', () => {
  it('reads the Bearer account and so never mints a token for the cookie account', async () => {
    const encodeSpy = vi.fn(async () => 'minted');
    const seen = [];
    const guard = sessionGuard({
      env: { AUTH_SECRET: SECRET, AUTH_JWT_REFRESH_AFTER_SECONDS: '60' },
      encode: encodeSpy,
      loadRevocation: async () => ({
        isTokenRevoked: async (sub) => {
          seen.push(String(sub));
          return false;
        },
      }),
    });
    const req = request({ bearer: newToken, cookie: alexToken });
    const c = {
      req: { raw: req, path: '/api/pets', header: (name) => req.headers.get(name) ?? undefined },
      res: new Response('{}', { status: 200 }),
      json: (body, status) => new Response(JSON.stringify(body), { status }),
    };
    await guard(c, async () => {});
    expect(seen).toEqual([NEW_GOOGLE.sub]);
    // The fresh Bearer token is below the refresh threshold, so nothing is minted; the old Alex cookie would have been.
    expect(encodeSpy).not.toHaveBeenCalled();
    expect(c.res.headers.get('X-Pawpi-Refreshed-Token')).toBeNull();
  });
});
