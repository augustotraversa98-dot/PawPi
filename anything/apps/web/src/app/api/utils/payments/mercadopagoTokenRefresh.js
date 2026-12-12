// payments/mercadopagoTokenRefresh — keep every provider's MercadoPago connection alive.
//
// A provider (vet, shop, walker) connects MercadoPago once via OAuth. MercadoPago's access token lives 180 days, so
// without renewal every checkout for that provider starts failing ~6 months after they connected. This sweep, run by
// the daily payments cron, renews tokens that expire within `withinDays` using the stored refresh_token.
//
// Cross-provider and identity-less, so it reads/writes ONLY through the 0199 SECURITY DEFINER functions
// (provider_payment_accounts is provider-admin-only FORCE RLS). Before 0199 is applied the sweep reports
// `skipped: 'migration_not_applied'` and changes nothing. One provider failing never stops the others.
// Tokens are decrypted/encrypted in-process only and never logged.

import sql from '../sql';
import { mercadopagoConfig, ProviderPaymentAccountError } from './config';
import { refreshOAuthToken } from './mercadopago';
import { decryptToken, encryptToken } from './tokenCrypto';

export const DEFAULT_REFRESH_WINDOW_DAYS = 30;

export async function refreshExpiringMercadoPagoTokens({ withinDays = DEFAULT_REFRESH_WINDOW_DAYS } = {}) {
  const result = { due: 0, refreshed: 0, failed: [], skipped: null };
  if (!mercadopagoConfig()) {
    result.skipped = 'not_configured';
    return result;
  }

  let due;
  try {
    due = await sql`SELECT * FROM app_mp_accounts_due_for_refresh(${withinDays}::int)`;
  } catch (err) {
    // 42883 = undefined_function: migration 0199 not applied yet. Degrade, never crash the cron.
    if (err?.code === '42883') {
      result.skipped = 'migration_not_applied';
      return result;
    }
    throw err;
  }

  result.due = due.length;
  for (const row of due) {
    try {
      const token = await refreshOAuthToken(decryptToken(row.refresh_token));
      const stored = await sql`
        SELECT app_mp_store_refreshed_token(
          ${row.provider_id}::int,
          ${encryptToken(token.accessToken)},
          ${encryptToken(token.refreshToken ?? null)},
          ${sql.json(token.meta ?? {})}
        ) AS ok
      `;
      if (stored[0]?.ok) result.refreshed += 1;
      else result.failed.push({ providerId: row.provider_id, reason: 'not_stored' });
    } catch (err) {
      const reason = err instanceof ProviderPaymentAccountError ? 'needs_reconnect' : 'error';
      // Provider id + reason only: never the token or the raw error (it could echo ciphertext).
      console.error('[mp-token-refresh] provider', row.provider_id, reason);
      result.failed.push({ providerId: row.provider_id, reason });
    }
  }
  return result;
}
