import { describe, it, expect, vi } from 'vitest';
import { Hono } from 'hono';
import { errorScrub, looksLeaky, scrubErrorBody, GENERIC_CLIENT_ERROR, GENERIC_SERVER_ERROR } from './errorScrub.js';

// Real messages Postgres / porsager / Node produce, i.e. what an error-based prober hopes to read.
const LEAKY = [
  'column "passwrd" does not exist',
  'relation "auth_users" does not exist',
  'column users.email does not exist',
  'duplicate key value violates unique constraint "user_profiles_username_key"',
  'insert or update on table "pets" violates foreign key constraint "pets_owner_user_id_fkey"',
  'null value in column "owner_user_id" of relation "pets" violates not-null constraint',
  'syntax error at or near "OR"',
  'invalid input syntax for type integer: "1 OR 1=1"',
  'value "99999999999" is out of range for type integer',
  'value too long for type character varying(80)',
  'permission denied for table auth_accounts',
  'new row violates row-level security policy for table "posts"',
  'current transaction is aborted, commands ignored until end of transaction block',
  'canceling statement due to statement timeout',
  'connect ECONNREFUSED 10.0.0.4:5432',
  "TypeError: Cannot read properties of undefined (reading 'id')",
  'at handler (/app/build/server/assets/route-abc.js:12:7)',
  'operator does not exist: integer = text',
];

const FRIENDLY = [
  'Pet not found',
  'Not authorized for this provider',
  'That handle is taken',
  'Invalid species',
  'Too many attempts. Wait a few minutes and try again.',
  'Estás haciendo eso demasiado rápido. Esperá un momento y volvé a intentar.',
  'The email or password is incorrect.',
  'Body size limit exceeded',
  'Internal server error',
  'Failed to fetch provider',
  'slug already in use',
];

describe('looksLeaky', () => {
  it.each(LEAKY)('flags %s', (text) => expect(looksLeaky(text)).toBe(true));
  it.each(FRIENDLY)('keeps %s', (text) => expect(looksLeaky(text)).toBe(false));
});

describe('scrubErrorBody', () => {
  it('replaces leaky strings, drops internal-only keys, keeps codes and friendly fields', () => {
    const out = scrubErrorBody(
      { error: 'column "x" does not exist', code: 'bad_input', detail: 'Key (id)=(1) exists.', field: 'name' },
      400,
    );
    expect(out).toEqual({ error: GENERIC_CLIENT_ERROR, code: 'bad_input', field: 'name' });
  });
  it('uses the server message on 5xx and walks nested objects', () => {
    expect(scrubErrorBody({ error: { message: 'syntax error at or near "x"' } }, 500)).toEqual({
      error: { message: GENERIC_SERVER_ERROR },
    });
  });
  it('returns null when nothing changes', () => {
    expect(scrubErrorBody({ error: 'Pet not found' }, 404)).toBeNull();
  });
});

describe('errorScrub middleware', () => {
  const build = () => {
    const app = new Hono();
    app.use('/api/*', errorScrub());
    app.get('/api/leak', (c) => c.json({ error: 'relation "secret_table" does not exist', code: 'x' }, 500));
    app.get('/api/friendly', (c) => c.json({ error: 'Pet not found' }, 404));
    app.get('/api/ok', (c) => c.json({ note: 'column "a" does not exist' }));
    app.get('/api/throw', () => {
      throw new Error('duplicate key value violates unique constraint "k"');
    });
    app.onError((err, c) => c.json({ error: err.message }, 500)); // a worst-case handler that echoes the error
    return app;
  };

  it('rewrites a leaky error answer and logs the original server-side only', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await build().request('/api/leak');
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: GENERIC_SERVER_ERROR, code: 'x' });
    expect(spy.mock.calls.flat().join(' ')).toContain('secret_table');
    spy.mockRestore();
  });

  it('also covers app.onError answers', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await build().request('/api/throw');
    const text = await res.text();
    expect(text).not.toContain('duplicate key');
    spy.mockRestore();
  });

  it('leaves friendly errors and every 2xx untouched', async () => {
    const app = build();
    expect(await (await app.request('/api/friendly')).json()).toEqual({ error: 'Pet not found' });
    expect(await (await app.request('/api/ok')).json()).toEqual({ note: 'column "a" does not exist' });
  });
});
