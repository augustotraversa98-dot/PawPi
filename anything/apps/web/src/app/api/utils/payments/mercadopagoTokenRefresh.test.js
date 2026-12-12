import { describe, it, expect, vi, beforeEach } from 'vitest';

// The daily MercadoPago token-renewal sweep. sql + the adapter + token crypto are mocked: proves it reads and writes
// ONLY through the 0199 DEFINER functions, encrypts what it stores, degrades before 0199 is applied, and that one
// provider failing never stops the others.

vi.mock('../sql', () => {
  const fn = vi.fn();
  fn.json = (v) => ({ __json: v });
  return { default: fn };
});
vi.mock('./mercadopago', () => ({ refreshOAuthToken: vi.fn() }));
vi.mock('./tokenCrypto', () => ({
  decryptToken: vi.fn((v) => (v == null ? v : String(v).replace(/^enc:/, ''))),
  encryptToken: vi.fn((v) => (v == null ? null : `enc:${v}`)),
}));
vi.mock('./config', async (orig) => {
  const real = await orig();
  return { ...real, mercadopagoConfig: vi.fn(() => ({ clientId: 'c' })) };
});

import sql from '../sql';
import { refreshOAuthToken } from './mercadopago';
import { mercadopagoConfig, ProviderPaymentAccountError } from './config';
import { refreshExpiringMercadoPagoTokens } from './mercadopagoTokenRefresh';

const sqlText = (call) => call[0].join('?');

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mercadopagoConfig.mockReturnValue({ clientId: 'c' });
});

describe('refreshExpiringMercadoPagoTokens', () => {
  it('skips cleanly when the platform MercadoPago keys are unset', async () => {
    mercadopagoConfig.mockReturnValue(null);
    const out = await refreshExpiringMercadoPagoTokens();
    expect(out.skipped).toBe('not_configured');
    expect(sql).not.toHaveBeenCalled();
  });

  it('skips (no crash) before migration 0199 is applied', async () => {
    sql.mockRejectedValueOnce(Object.assign(new Error('function does not exist'), { code: '42883' }));
    const out = await refreshExpiringMercadoPagoTokens();
    expect(out.skipped).toBe('migration_not_applied');
  });

  it('rethrows any other DB error', async () => {
    sql.mockRejectedValueOnce(new Error('boom'));
    await expect(refreshExpiringMercadoPagoTokens()).rejects.toThrow('boom');
  });

  it('renews each due token through the DEFINER functions and stores them encrypted', async () => {
    sql.mockResolvedValueOnce([{ provider_id: 3, refresh_token: 'enc:TG-old', expires_at: '2027-01-30' }]);
    refreshOAuthToken.mockResolvedValueOnce({ accessToken: 'APP_USR-new', refreshToken: 'TG-new', meta: { expires_in: 1 } });
    sql.mockResolvedValueOnce([{ ok: true }]);

    const out = await refreshExpiringMercadoPagoTokens({ withinDays: 30 });

    expect(sqlText(sql.mock.calls[0])).toContain('app_mp_accounts_due_for_refresh');
    expect(sql.mock.calls[0][1]).toBe(30);
    expect(refreshOAuthToken).toHaveBeenCalledWith('TG-old');
    expect(sqlText(sql.mock.calls[1])).toContain('app_mp_store_refreshed_token');
    expect(sql.mock.calls[1].slice(1)).toEqual([3, 'enc:APP_USR-new', 'enc:TG-new', { __json: { expires_in: 1 } }]);
    expect(out).toEqual({ due: 1, refreshed: 1, failed: [], skipped: null });
  });

  it('one provider failing never stops the next; a dead refresh token is reported as needs_reconnect', async () => {
    sql.mockResolvedValueOnce([
      { provider_id: 3, refresh_token: 'enc:a' },
      { provider_id: 4, refresh_token: 'enc:b' },
      { provider_id: 5, refresh_token: 'enc:c' },
    ]);
    refreshOAuthToken
      .mockRejectedValueOnce(new ProviderPaymentAccountError('mercadopago', 'token_invalid'))
      .mockRejectedValueOnce(new Error('MercadoPago token refresh failed (503)'))
      .mockResolvedValueOnce({ accessToken: 'x', refreshToken: null, meta: {} });
    sql.mockResolvedValueOnce([{ ok: true }]);

    const out = await refreshExpiringMercadoPagoTokens();
    expect(out.refreshed).toBe(1);
    expect(out.failed).toEqual([
      { providerId: 3, reason: 'needs_reconnect' },
      { providerId: 4, reason: 'error' },
    ]);
    // a missing new refresh token is passed as NULL so the DEFINER keeps the old one
    expect(sql.mock.calls[1][3]).toBeNull();
    // never logs a token
    for (const c of console.error.mock.calls) expect(c.join(' ')).not.toMatch(/enc:|APP_USR|TG-/);
  });
});
