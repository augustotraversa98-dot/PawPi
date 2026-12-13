// payments/mercadopago — the MercadoPago adapter (ticket 2.3). Fiat rail, primary.
//
// Model: SPLIT PAYMENTS. The platform is a MercadoPago "marketplace" app; each provider
// connects via OAuth (we store their user access token in provider_payment_accounts). A
// checkout is created on the provider's account with the platform's commission
// (marketplace_fee), so MercadoPago splits the money automatically. Webhooks are
// signature-verified before we trust them.
//
// KEY-STUBBED: this adapter reads env keys (MP_CLIENT_ID/SECRET/WEBHOOK_SECRET, redirect
// URI) via payments/config. When unset, callers get PaymentsNotConfiguredError and the
// route returns a clean 503 — the adapter NEVER crashes on missing keys. The actual
// MercadoPago HTTP calls are isolated behind small, individually-mockable functions so
// the real API integration (Tats's account/keys) drops in without touching the layer.

import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  mercadopagoConfig,
  commissionCents,
  PaymentsNotConfiguredError,
  ProviderPaymentAccountError,
} from './config';
import { thirdPartySignal } from '../thirdPartyFetch';
import { orderKindLabel, orderTitle } from './orderLabel';
import { BOOKING_PAYMENT_HOLD_MINUTES } from './bookingPayment';

export const RAIL = 'mercadopago';

// ── OAuth connect (provider onboarding) ──────────────────────────────────────
// Build the URL a provider is sent to in order to authorize the platform marketplace
// app on their MercadoPago account. `state` is an opaque value we generate + verify on
// callback (CSRF + provider binding). Returns null-config → caller surfaces 503.
export function buildOAuthUrl({ state }) {
  const cfg = mercadopagoConfig();
  if (!cfg) throw new PaymentsNotConfiguredError(RAIL);
  if (!cfg.redirectUri) {
    // Redirect URI is required specifically for the OAuth flow.
    throw new PaymentsNotConfiguredError(RAIL);
  }
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    response_type: 'code',
    platform_id: 'mp',
    redirect_uri: cfg.redirectUri,
    state,
  });
  return `https://auth.mercadopago.com/authorization?${params.toString()}`;
}

// Exchange the OAuth `code` for the provider's access/refresh token. Isolated so tests
// mock it; the real call POSTs to https://api.mercadopago.com/oauth/token.
export async function exchangeOAuthCode(code) {
  const cfg = mercadopagoConfig();
  if (!cfg) throw new PaymentsNotConfiguredError(RAIL);
  const res = await fetch('https://api.mercadopago.com/oauth/token', {
    signal: thirdPartySignal(), method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      code,
      redirect_uri: cfg.redirectUri,
    }),
  });
  if (!res.ok) {
    throw new Error(`MercadoPago OAuth exchange failed (${res.status})`);
  }
  const data = await res.json();
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    accountRef: data.user_id != null ? String(data.user_id) : null,
    meta: tokenMeta(data),
  };
}

// Renew a provider's OAuth access token with its refresh_token (POST /oauth/token,
// grant_type=refresh_token). MercadoPago access tokens live 180 days; the daily payments
// cron renews them before they lapse so a vet's checkout never silently stops working.
// Returns the same shape as exchangeOAuthCode. Never logs or echoes the tokens.
export async function refreshOAuthToken(refreshToken) {
  const cfg = mercadopagoConfig();
  if (!cfg) throw new PaymentsNotConfiguredError(RAIL);
  if (!refreshToken) throw new ProviderPaymentAccountError(RAIL, 'token_invalid');
  const res = await fetch('https://api.mercadopago.com/oauth/token', {
    signal: thirdPartySignal(), method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'refresh_token',
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      refresh_token: refreshToken,
    }),
  });
  if (!res.ok) {
    // 400 invalid_grant = the refresh token was revoked/expired: only a reconnect fixes it.
    if (res.status === 400 || res.status === 401) {
      throw new ProviderPaymentAccountError(RAIL, 'token_invalid');
    }
    throw new Error(`MercadoPago token refresh failed (${res.status})`);
  }
  const data = await res.json();
  if (!data?.access_token) throw new Error('MercadoPago token refresh returned no access_token');
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? null,
    accountRef: data.user_id != null ? String(data.user_id) : null,
    meta: tokenMeta(data),
  };
}

// Non-secret token metadata we keep in provider_payment_accounts.meta. `expires_at` is an
// absolute ISO time so the refresh sweep never has to guess when the token was issued.
export function tokenMeta(data, now = Date.now()) {
  const expiresIn = Number(data?.expires_in);
  const meta = { scope: data?.scope ?? null, expires_in: data?.expires_in ?? null };
  if (Number.isFinite(expiresIn) && expiresIn > 0) {
    meta.expires_at = new Date(now + expiresIn * 1000).toISOString();
  }
  return meta;
}

// ── Checkout ─────────────────────────────────────────────────────────────────
// Create a split-payment Checkout preference on the provider's connected account.
// `account` is the provider_payment_accounts row (carries the provider's access_token).
// Returns { externalId, checkoutUrl, commissionCents } — the layer persists these.
export async function createCheckout({ order, account, idempotencyKey, payer }) {
  const cfg = mercadopagoConfig();
  if (!cfg) throw new PaymentsNotConfiguredError(RAIL);
  if (!account?.access_token) {
    // DISTINCT from platform-keys-missing: the provider has not completed OAuth connect
    // (no account row / null token). Surfaced as a clear "hasn't connected" 409, not the
    // ambiguous "rail is missing env keys" 503.
    throw new ProviderPaymentAccountError(RAIL, 'not_connected');
  }
  // A DONATION goes 100% to the place: PawPi takes no commission on it (Mercado Pago's own processing fee still
  // applies, charged by Mercado Pago to the seller as on any payment). Every other kind uses the platform rate.
  const fee = order.kind === 'donation' ? 0 : commissionCents(order.amount_cents);
  // Richer item metadata (id/description/category_id) improves MercadoPago's "Calidad de
  // integración" score. All ADDITIVE — amounts and the split (marketplace_fee) are
  // untouched.
  const preference = {
    items: [
      {
        id: String(order.id),
        title: orderTitle(order),
        description: `${orderKindLabel(order.kind)} a través de PawPi (pedido #${order.id})`,
        category_id: itemCategory(order.kind),
        quantity: 1,
        unit_price: order.amount_cents / 100,
        currency_id: order.currency,
      },
    ],
    external_reference: String(order.id),
    // Shown on the payer's card statement — MP recommends a stable descriptor.
    statement_descriptor: 'PAWPI',
  };
  // Split fee ONLY when the platform actually takes a commission. MP accepts marketplace_fee:0,
  // but a zero-value split is a needless edge case on the money path — omit it so a
  // no-commission charge is a plain payment to the seller. Set PLATFORM_COMMISSION_BPS to enable
  // the split.
  if (fee > 0) preference.marketplace_fee = fee / 100;
  // Payer identity of the paying owner. MercadoPago's own integration checklist flags a
  // missing payer as a quality gap and a known trigger of the generic "algo salió mal"
  // (PXB01) at checkout. Purely additive: we send ONLY the fields we actually have and
  // NEVER an empty string (each is included only when present).
  const payerFields = buildPayer(payer);
  if (payerFields) preference.payer = payerFields;
  // Wire the IPN/webhook per-preference so MercadoPago POSTs the payment status back to
  // OUR endpoint — the ONLY signal that flips an order to 'paid' (there is no return
  // deep-link). Without this, reconciliation depends solely on a webhook URL registered
  // by hand in the MP dashboard; a real payment can succeed while the order stays
  // 'pending' forever. Only set when a PUBLIC https base URL is configured (prod): a
  // localhost/unset URL is omitted so preference creation never fails on a bad
  // notification_url (tests/local keep today's behaviour).
  const notificationUrl = webhookUrl();
  // `order_ref` lets the webhook LOCATE our ledger row (and the seller whose token it must fetch the payment
  // with) from MercadoPago's payment id; MercadoPago appends data.id/type to this URL, preserving our query.
  if (notificationUrl) {
    preference.notification_url = `${notificationUrl}?order_ref=${encodeURIComponent(String(order.id))}`;
  }
  // Return URLs the payer is bounced back to after paying. MercadoPago's testing
  // checklist REQUIRES valid HTTPS return URLs; auto_return only fires when back_urls is
  // present, so we set them together and ONLY when a public https base is configured
  // (same omit-in-tests/local guard as notification_url — never send a bad/localhost URL).
  // A BOOKING holds its slot only for BOOKING_PAYMENT_HOLD_MINUTES (bookingPayment.js); after that the slot is released
  // to other owners. Expire the preference at the same moment so nobody can pay late for a slot that is no longer
  // theirs (MercadoPago then refuses the payment and nothing is charged).
  if (order.kind === 'booking') {
    const now = Date.now();
    preference.expires = true;
    preference.expiration_date_from = mpDate(now - 60 * 1000);
    preference.expiration_date_to = mpDate(now + BOOKING_PAYMENT_HOLD_MINUTES * 60 * 1000);
    // Instant answers only: binary_mode makes MercadoPago approve or reject on the spot (no "in review" payment that
    // could be approved hours after the slot was released), and cash/ATM tickets (Rapipago, Pago Fácil, …) are
    // excluded because they are paid days later.
    preference.binary_mode = true;
    preference.payment_methods = { excluded_payment_types: [{ id: 'ticket' }, { id: 'atm' }] };
  }
  const back = backUrls();
  if (back) {
    preference.back_urls = back;
    preference.auto_return = 'approved';
  }

  const res = await fetch('https://api.mercadopago.com/checkout/preferences', {
    signal: thirdPartySignal(), method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${account.access_token}`,
      'X-Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(preference),
  });
  if (!res.ok) {
    // 401 = the provider's stored token was revoked or expired: they must reconnect. Say so
    // plainly (409 account_token_invalid) instead of a generic 500.
    if (res.status === 401) throw new ProviderPaymentAccountError(RAIL, 'token_invalid');
    throw new Error(`MercadoPago checkout failed (${res.status})`);
  }
  const data = await res.json();
  return {
    externalId: data.id != null ? String(data.id) : null,
    checkoutUrl: data.init_point ?? data.sandbox_init_point ?? null,
    commissionCents: fee,
  };
}

// ── Webhook ──────────────────────────────────────────────────────────────────
// Verify the webhook signature. MercadoPago sends `x-signature: ts=<t>,v1=<hmac>` and
// `x-request-id`; the signed manifest is `id:<data.id>;request-id:<rid>;ts:<t>;` HMAC'd
// with the app's webhook secret. We recompute and timing-safe compare.
export function verifyWebhook({ headers, dataId }) {
  const cfg = mercadopagoConfig();
  if (!cfg) throw new PaymentsNotConfiguredError(RAIL);
  const sigHeader = headers['x-signature'] || headers['X-Signature'];
  const requestId = headers['x-request-id'] || headers['X-Request-Id'];
  if (!sigHeader) return false;
  const parts = Object.fromEntries(
    String(sigHeader)
      .split(',')
      .map((kv) => kv.split('=').map((s) => s.trim())),
  );
  const ts = parts.ts;
  const v1 = parts.v1;
  if (!ts || !v1) return false;
  // MercadoPago signs an alphanumeric data.id in LOWERCASE even when the URL carries it as sent, so try
  // both spellings (still an HMAC check — a forger cannot produce either without the secret).
  const ids = [dataId, typeof dataId === 'string' ? dataId.toLowerCase() : dataId];
  return [...new Set(ids)].some((id) => {
    const manifest = `id:${id};request-id:${requestId ?? ''};ts:${ts};`;
    const expected = createHmac('sha256', cfg.webhookSecret)
      .update(manifest)
      .digest('hex');
    return safeEqualHex(expected, v1);
  });
}

// Pull what we need out of a MercadoPago notification, tolerating every shape the rail uses (flow matrix F3-02).
// Pure — no keys, no I/O. `query` is the notification URL's query string as an object; `body` the parsed JSON
// body (or {}).
//
//   Webhooks (v1)   POST …?data.id=<payment id>&type=payment      body {"action":"payment.updated","type":"payment",
//                                                                  "data":{"id":"<payment id>"},"user_id":"<seller>",…}
//   Legacy IPN      POST …?id=<payment id>&topic=payment           body empty, or {"resource":"<id or URL>","topic":"payment"}
//   Other topics    merchant_order, plan, subscription_*, …        acknowledged, never settled
//
// We deliberately take NO status from the notification: it is unauthenticated apart from the signed data.id.
// The authoritative status comes from GET /v1/payments/{id} (getPaymentStatus). The only other thing we read is
// an ORDER REFERENCE used purely to LOCATE our ledger row (and so the seller whose token to fetch with):
//   1. `order_ref` — appended to the per-preference notification_url by createCheckout, and
//   2. body.external_reference / body.data.external_reference — tolerated for payloads that carry it.
// A wrong or forged reference cannot settle anything: the fetched payment's own external_reference must equal
// the located order (handleWebhook), and the signature covers data.id.
export function extractNotification({ query, body } = {}) {
  const q = query && typeof query === 'object' ? query : {};
  const b = body && typeof body === 'object' ? body : {};
  const topic = firstString(q.type, q.topic, b.type, b.topic);
  const kind = topic === 'payment' ? 'payment' : topic ? 'other' : null;
  const dataId = firstString(
    q['data.id'],
    b.data?.id,
    topic === 'payment' ? q.id : null,
    resourceTail(b.resource),
  );
  const orderRef = firstString(
    q.order_ref,
    b.external_reference,
    b.data?.external_reference,
  );
  return { kind, dataId, orderRef };
}

// First value that is a non-empty string or finite number, as a trimmed string; else null.
function firstString(...vals) {
  for (const v of vals) {
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    if (typeof v === 'string' && v.trim() !== '') return v.trim();
  }
  return null;
}

// IPN `resource` is either a bare id or a URL ending in the id.
function resourceTail(resource) {
  if (typeof resource !== 'string' || resource.trim() === '') return null;
  const tail = resource.trim().split('?')[0].split('/').filter(Boolean).pop();
  return tail || null;
}

// Map MercadoPago's payment status to our ledger status. Pure — no keys needed.
export function mapStatus(rawStatus) {
  switch (rawStatus) {
    case 'approved':
      return 'approved';
    case 'refunded':
    case 'charged_back':
      return 'refunded';
    case 'rejected':
    case 'cancelled':
      return 'failed';
    default:
      return 'pending';
  }
}

// Fetch the authoritative payment status from MercadoPago (reconciliation after a
// webhook tells us only an id). Isolated for mocking.
export async function getPaymentStatus({ externalId, account }) {
  const cfg = mercadopagoConfig();
  if (!cfg) throw new PaymentsNotConfiguredError(RAIL);
  const token = account?.access_token ?? cfg.clientSecret;
  const res = await fetch(
    `https://api.mercadopago.com/v1/payments/${externalId}`,
    { signal: thirdPartySignal(), headers: { authorization: `Bearer ${token}` } },
  );
  if (!res.ok) throw new Error(`MercadoPago status fetch failed (${res.status})`);
  const data = await res.json();
  return {
    rawStatus: data.status,
    status: mapStatus(data.status),
    // We set external_reference to the ORDER id in the preference; the webhook uses it to confirm the fetched
    // payment really belongs to the order it located.
    externalReference: data.external_reference != null ? String(data.external_reference) : null,
    // For the business's records: MercadoPago's operation number, when it was approved and how it was paid.
    paymentId: data.id != null ? String(data.id) : null,
    approvedAt: typeof data.date_approved === 'string' ? data.date_approved : null,
    method: describeMethod(data),
  };
}

// "visa ···· 4242", "account_money", … — never more than the brand and the last four digits.
function describeMethod(data) {
  const brand = typeof data?.payment_method_id === 'string' ? data.payment_method_id : null;
  const last4 = typeof data?.card?.last_four_digits === 'string' ? data.card.last_four_digits : null;
  if (!brand) return null;
  return last4 ? `${brand} ···· ${last4}` : brand;
}

// ── Refund ───────────────────────────────────────────────────────────────────
export async function refund({ payment, account }) {
  const cfg = mercadopagoConfig();
  if (!cfg) throw new PaymentsNotConfiguredError(RAIL);
  if (!account?.access_token) throw new PaymentsNotConfiguredError(RAIL);
  const res = await fetch(
    `https://api.mercadopago.com/v1/payments/${payment.external_id}/refunds`,
    {
      signal: thirdPartySignal(), method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${account.access_token}`,
      },
      body: JSON.stringify({}),
    },
  );
  if (!res.ok) throw new Error(`MercadoPago refund failed (${res.status})`);
  return { status: 'refunded' };
}

// ── Payout ───────────────────────────────────────────────────────────────────
// With split payments the provider's share settles automatically to their MP account,
// so an explicit payout is a no-op confirmation for this rail (documented). We still
// return a status so the layer records a payouts row uniformly across rails.
export async function payout() {
  const cfg = mercadopagoConfig();
  if (!cfg) throw new PaymentsNotConfiguredError(RAIL);
  return { status: 'paid', externalId: null };
}

// Resolve the public MercadoPago webhook URL from APP_BASE_URL. Returns null unless a
// PUBLIC https base is configured — MercadoPago rejects a non-public notification_url, so
// we omit it rather than risk failing preference creation in tests/local.
export function webhookUrl() {
  const base = process.env.APP_BASE_URL;
  if (!base || !/^https:\/\//i.test(base)) return null;
  return `${base.replace(/\/+$/, '')}/api/payments/webhooks/mercadopago`;
}

// Build the { success, failure, pending } return URLs from a PUBLIC https APP_BASE_URL.
// Returns null for an unset/non-public base so we never send a bad (localhost/http) URL —
// MercadoPago's checklist requires valid HTTPS return URLs, and auto_return needs them.
export function backUrls() {
  const base = process.env.APP_BASE_URL;
  if (!base || !/^https:\/\//i.test(base)) return null;
  const root = base.replace(/\/+$/, '');
  return {
    success: `${root}/?payment=success`,
    failure: `${root}/?payment=failure`,
    pending: `${root}/?payment=pending`,
  };
}

// Map an order kind to a MercadoPago item category_id (used only to enrich the item for
// the quality score). Everything but a physical 'product' is a service in our catalog.
function itemCategory(kind) {
  return kind === 'product' ? 'others' : 'services';
}

// Assemble a MercadoPago `payer` object from whatever owner fields we have, dropping any
// that are missing/blank so we NEVER send an empty string. Returns null when nothing is
// present (the caller then omits `payer` entirely).
function buildPayer(payer) {
  if (!payer || typeof payer !== 'object') return null;
  const out = {};
  const name = typeof payer.name === 'string' ? payer.name.trim() : '';
  const surname = typeof payer.surname === 'string' ? payer.surname.trim() : '';
  const email = typeof payer.email === 'string' ? payer.email.trim() : '';
  if (name) out.name = name;
  if (surname) out.surname = surname;
  if (email) out.email = email;
  return Object.keys(out).length ? out : null;
}

// timing-safe hex comparison that never throws on length mismatch.
function safeEqualHex(a, b) {
  const ab = Buffer.from(String(a), 'hex');
  const bb = Buffer.from(String(b), 'hex');
  if (ab.length !== bb.length || ab.length === 0) return false;
  return timingSafeEqual(ab, bb);
}

// MercadoPago date format for preference expiry: ISO 8601 with milliseconds and an explicit offset.
function mpDate(ms) {
  return new Date(ms).toISOString().replace('Z', '+00:00');
}
