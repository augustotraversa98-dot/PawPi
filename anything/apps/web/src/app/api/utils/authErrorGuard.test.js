import { describe, expect, it, vi } from 'vitest';
import { InvalidProvider } from '@auth/core/errors';
import { authErrorGuard } from './authErrorGuard.js';

describe('authErrorGuard', () => {
  it('turns a thrown AuthError into a 400 instead of the generic 500', async () => {
    const handler = vi.fn(() => {
      throw new InvalidProvider('Callback for provider type (credentials) is not supported');
    });
    const c = { json: vi.fn((body, status) => ({ body, status })) };
    const res = await authErrorGuard(handler)(c, vi.fn());
    expect(c.json).toHaveBeenCalledWith(expect.any(Object), 400);
    expect(res.status).toBe(400);
  });

  it('re-throws anything that is not an AuthError', async () => {
    const handler = vi.fn(() => {
      throw new Error('boom');
    });
    const c = { json: vi.fn() };
    await expect(authErrorGuard(handler)(c, vi.fn())).rejects.toThrow('boom');
    expect(c.json).not.toHaveBeenCalled();
  });

  it('passes through a normal response unchanged', async () => {
    const response = new Response(null, { status: 302 });
    const handler = vi.fn(async () => response);
    const c = { json: vi.fn() };
    const res = await authErrorGuard(handler)(c, vi.fn());
    expect(res).toBe(response);
  });
});
