import { describe, it, expect, vi, beforeEach } from 'vitest';

// POST /api/payments/checkout — auth, sql, resolveUserId, the payment layer, and provider-notify
// are mocked at the module boundary.
//
// B1 (night-run #1) — FAIL-CLOSED server-side pricing: the client's amount_cents is NEVER charged
// as-is except for a bounded donation. `product` is priced from the catalog / rx-fulfillment row.
// BOOKINGS-PRICING (2026-08-21) wires the priceable kinds to a server price source: booking →
// provider_services policy OR transport_trips fare; adoption_fee → adoptable_listings fee. A tampered
// amount_cents can never change the charge (regression tests below); a priceable entity with no amount
// returns `no_payment_required` (book/apply free instead), and a kind with no price reference still
// fails closed with `pricing_not_configured`. `subscription` is LEAD-GEN ONLY for v1 (insurance has no
// in-app premium payment) — it is always rejected with `not_available`.

import { POST } from './route';
import { auth } from '@/auth';
import sql from '@/app/api/utils/sql';
import { resolveUserId } from '@/app/api/utils/currentUser';
import { createCheckout } from '@/app/api/utils/payments';
import { providerIsUnclaimed } from '@/app/api/utils/providerClaim';
import {
  PaymentsNotConfiguredError,
  ProviderPaymentAccountError,
} from '@/app/api/utils/payments/config';

vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/app/api/utils/sql', () => ({ default: vi.fn() }));
vi.mock('@/app/api/utils/currentUser', () => ({ resolveUserId: vi.fn() }));
vi.mock('@/app/api/utils/payments', () => ({ createCheckout: vi.fn() }));
// withSavepoint runs its callback as before (no request transaction in a unit test); the spy records which statements ran
// inside it, so a refused checkout is known to roll its order back.
const savepointLog = { depth: 0, inside: [] };
vi.mock('@/app/api/utils/requestContext', async (importOriginal) => ({
  ...(await importOriginal()),
  withSavepoint: vi.fn(async (fn) => {
    savepointLog.depth += 1;
    try {
      return await fn();
    } finally {
      savepointLog.depth -= 1;
    }
  }),
}));
// Provider notification does its own DB work; mock it so it can't shift the sql call sequence the
// pricing assertions rely on.
vi.mock('@/app/api/utils/providerNotify', () => ({ notifyProviderTeam: vi.fn() }));
// The claim lookup is mocked for the same reason; it answers "claimed" unless a test says otherwise.
vi.mock('@/app/api/utils/providerClaim', async (importOriginal) => ({
  ...(await importOriginal()),
  providerIsUnclaimed: vi.fn(),
}));

const SESSION = { user: { id: 42 }, expires: '9999999999' };
const jsonReq = (body) =>
  new Request('http://localhost/api/payments/checkout', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  // The platform's MercadoPago keys are set (placeholders): the rail is configured unless a test unsets them.
  vi.stubEnv('MP_CLIENT_ID', 'test-client');
  vi.stubEnv('MP_CLIENT_SECRET', 'test-secret');
  vi.stubEnv('MP_WEBHOOK_SECRET', 'test-webhook');
  savepointLog.inside = [];
  sql.mockImplementation((strings, ...values) => {
    const text = strings.join(' ');
    if (savepointLog.depth > 0) savepointLog.inside.push(text);
    return Promise.resolve(text.includes('INSERT INTO orders') ? [{ id: 10, amount_cents: 10000 }] : []);
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  resolveUserId.mockResolvedValue(7);
});

// A DONATION reaches order-creation + the payment layer (it's the one kind that legitimately uses a
// client amount), so it's the baseline for the plumbing/error-path tests.
const DONATION = {
  provider_id: 5,
  kind: 'donation',
  amount_cents: 10000,
  rail: 'mercadopago',
};

describe('POST /api/payments/checkout — plumbing', () => {
  it('anonymous → 401, no DB', async () => {
    auth.mockResolvedValue(undefined);
    const res = await POST(jsonReq(DONATION));
    expect(res.status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it('a listing nobody has claimed → 409 provider_unclaimed, before any order or charge', async () => {
    auth.mockResolvedValue(SESSION);
    providerIsUnclaimed.mockResolvedValueOnce(true);
    const res = await POST(jsonReq(DONATION));
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('provider_unclaimed');
    expect(providerIsUnclaimed).toHaveBeenCalledWith(DONATION.provider_id);
    expect(sql).not.toHaveBeenCalled();
    expect(createCheckout).not.toHaveBeenCalled();
  });

  it('invalid kind → 400', async () => {
    auth.mockResolvedValue(SESSION);
    const res = await POST(jsonReq({ ...DONATION, kind: 'bribe' }));
    expect(res.status).toBe(400);
    expect(sql).not.toHaveBeenCalled();
  });

  it('invalid rail → 400 (no single-rail assumption)', async () => {
    auth.mockResolvedValue(SESSION);
    const res = await POST(jsonReq({ ...DONATION, rail: 'paypal' }));
    expect(res.status).toBe(400);
  });

  it('creates the order then the layer checkout; returns 201', async () => {
    auth.mockResolvedValue(SESSION);
    const order = { id: 10, owner_user_id: 7, provider_id: 5, amount_cents: 10000 };
    sql.mockResolvedValueOnce([order]); // INSERT orders RETURNING *
    createCheckout.mockResolvedValue({
      payment: { id: 99, status: 'pending' },
      checkoutUrl: 'https://mp/checkout',
    });

    const res = await POST(jsonReq(DONATION));

    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.order).toEqual(order);
    expect(data.checkoutUrl).toBe('https://mp/checkout');
    expect(sql.mock.calls[0][0].join(' ')).toContain('INSERT INTO orders');
    expect(sql.mock.calls[0]).toEqual(expect.arrayContaining([7, 5, 'donation', 10000]));
    expect(createCheckout).toHaveBeenCalledWith(
      order,
      expect.objectContaining({ rail: 'mercadopago', idempotencyKey: 'order-10' }),
    );
  });

  it('payments-not-configured (thrown by the payment layer) → 503 with a plain sentence, not the env-key wording', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ id: 10, amount_cents: 10000 }]);
    createCheckout.mockRejectedValue(new PaymentsNotConfiguredError('mercadopago'));
    const res = await POST(jsonReq(DONATION));
    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.code).toBe('payments_not_configured');
    expect(data.error).not.toMatch(/env|rail|keys/i);
  });

  it('the rail has no platform keys → 503 before anything is priced or an order is written', async () => {
    vi.stubEnv('MP_CLIENT_ID', '');
    auth.mockResolvedValue(SESSION);
    const req = new Request('http://localhost/api/payments/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'accept-language': 'es-AR' },
      body: JSON.stringify(DONATION),
    });
    const res = await POST(req);
    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.code).toBe('payments_not_configured');
    expect(data.error).toBe(data.message_es);
    expect(data.message_es).toMatch(/No se cobró nada/);
    expect(data.message_en).toMatch(/Nothing was charged/);
    expect(sql).not.toHaveBeenCalled(); // nothing priced, no order written
    expect(createCheckout).not.toHaveBeenCalled();
  });

  it('a refused checkout rolls its order back: the order INSERT and the rail call share one savepoint', async () => {
    auth.mockResolvedValue(SESSION);
    let ranInsideSavepoint = false;
    createCheckout.mockImplementation(async () => {
      ranInsideSavepoint = savepointLog.depth > 0;
      throw new ProviderPaymentAccountError('mercadopago', 'not_connected');
    });
    const res = await POST(jsonReq(DONATION));
    expect(res.status).toBe(409);
    expect(ranInsideSavepoint).toBe(true);
    expect(savepointLog.inside.some((q) => q.includes('INSERT INTO orders'))).toBe(true);
  });

  it('provider-not-connected → 409 with code (NOT the platform 503)', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ id: 10, amount_cents: 10000 }]);
    createCheckout.mockRejectedValue(
      new ProviderPaymentAccountError('mercadopago', 'not_connected'),
    );
    const res = await POST(jsonReq(DONATION));
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('account_not_connected');
  });
});

describe('B1 fail-closed pricing', () => {
  // ---- product: shop-catalog path ----
  it('product: charges the SERVER catalog total, ignoring a tampered amount_cents', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([
        { id: 1, name: 'Kibble', price_cents: 2500, active: true, provider_id: 5 },
      ]) // shop_products lookup
      .mockResolvedValueOnce([{ id: 10, provider_id: 5, amount_cents: 5000 }]) // INSERT orders
      .mockResolvedValueOnce([]); // INSERT order_items
    createCheckout.mockResolvedValue({ payment: { id: 1 }, checkoutUrl: 'u' });

    const res = await POST(
      jsonReq({
        provider_id: 5,
        kind: 'product',
        rail: 'mercadopago',
        amount_cents: 1, // tampered — must be ignored
        items: [{ name: 'Kibble', quantity: 2, product_id: 1 }],
      }),
    );

    expect(res.status).toBe(201);
    // The order was created at the server total (2 × 2500), NOT the tampered 1 cent.
    const orderInsert = sql.mock.calls[1];
    expect(orderInsert[0].join(' ')).toContain('INSERT INTO orders');
    expect(orderInsert).toEqual(expect.arrayContaining([5000]));
    expect(orderInsert).not.toContain(1);
    // The line item is priced from the catalog and tied by product_id (not product_ref).
    const itemInsert = sql.mock.calls[2];
    expect(itemInsert[0].join(' ')).toContain('INSERT INTO order_items');
    expect(itemInsert[0].join(' ')).toContain('product_id');
    expect(itemInsert).toEqual(expect.arrayContaining([2500, 1])); // unit_cents from catalog, product_id
  });

  it('product: rejects an item that does not resolve to a real active product', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([]); // shop_products lookup → none
    const res = await POST(
      jsonReq({
        provider_id: 5,
        kind: 'product',
        rail: 'mercadopago',
        amount_cents: 1,
        items: [{ name: 'Ghost', quantity: 1, product_id: 999 }],
      }),
    );
    expect(res.status).toBe(404);
    expect((await res.json()).code).toBe('unpriceable_item');
    expect(createCheckout).not.toHaveBeenCalled();
  });

  // ---- product: rx-fulfillment path ----
  it('product/rxf: prices from the owner rx_fulfillment_orders row, ignoring the client amount', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([{ price_cents: 3200 }]) // rx_fulfillment_orders lookup
      .mockResolvedValueOnce([]) // one-time source lock
      .mockResolvedValueOnce([]) // no earlier order for this prescription
      .mockResolvedValueOnce([{ id: 12, amount_cents: 3200 }]); // INSERT orders
    createCheckout.mockResolvedValue({ payment: { id: 1 }, checkoutUrl: 'u' });

    const res = await POST(
      jsonReq({
        provider_id: 5,
        kind: 'product',
        rail: 'mercadopago',
        amount_cents: 1, // tampered
        source_ref: 'rxf-77',
      }),
    );

    expect(res.status).toBe(201);
    const orderInsert = sql.mock.calls[3];
    expect(orderInsert[0].join(' ')).toContain('INSERT INTO orders');
    expect(orderInsert).toEqual(expect.arrayContaining([3200]));
    expect(orderInsert).not.toContain(1);
    // The lookup was scoped to the caller (owner_user_id) and the parsed id.
    expect(sql.mock.calls[0]).toEqual(expect.arrayContaining([77, 7]));
  });

  it('product with no items and no priced reference → 400 pricing_not_configured', async () => {
    auth.mockResolvedValue(SESSION);
    const res = await POST(
      jsonReq({ provider_id: 5, kind: 'product', rail: 'mercadopago', amount_cents: 9999 }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('pricing_not_configured');
    expect(sql).not.toHaveBeenCalled();
  });

  // ---- booking: priced from the service's payment_policy ----
  it('booking (full policy): charges the SERVER price_cents, ignoring a tampered amount_cents', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([
        { payment_policy: 'full', price_cents: 8000, deposit_cents: 2000 },
      ]) // provider_services lookup
      .mockResolvedValueOnce([{ id: 30, amount_cents: 8000 }]); // INSERT orders
    createCheckout.mockResolvedValue({ payment: { id: 1 }, checkoutUrl: 'u' });

    const res = await POST(
      jsonReq({
        provider_id: 5,
        kind: 'booking',
        rail: 'mercadopago',
        amount_cents: 1, // tampered — must be ignored
        service_id: 9,
      }),
    );

    expect(res.status).toBe(201);
    // The service lookup is scoped to the service id + provider.
    expect(sql.mock.calls[0]).toEqual(expect.arrayContaining([9, 5]));
    const orderInsert = sql.mock.calls[1];
    expect(orderInsert[0].join(' ')).toContain('INSERT INTO orders');
    expect(orderInsert).toEqual(expect.arrayContaining([8000])); // server price, not 1
    expect(orderInsert).not.toContain(1);
  });

  it('booking (deposit policy): charges deposit_cents, not price_cents', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([
        { payment_policy: 'deposit', price_cents: 8000, deposit_cents: 2000 },
      ])
      .mockResolvedValueOnce([{ id: 31, amount_cents: 2000 }]);
    createCheckout.mockResolvedValue({ payment: { id: 1 }, checkoutUrl: 'u' });

    const res = await POST(
      jsonReq({ provider_id: 5, kind: 'booking', rail: 'mercadopago', amount_cents: 999999, service_id: 9 }),
    );
    expect(res.status).toBe(201);
    expect(sql.mock.calls[1]).toEqual(expect.arrayContaining([2000]));
    expect(sql.mock.calls[1]).not.toContain(8000);
  });

  it("booking ('none' policy): 400 no_payment_required, no order (book it free instead)", async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([
      { payment_policy: 'none', price_cents: 8000, deposit_cents: 2000 },
    ]);
    const res = await POST(
      jsonReq({ provider_id: 5, kind: 'booking', rail: 'mercadopago', amount_cents: 8000, service_id: 9 }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('no_payment_required');
    expect(createCheckout).not.toHaveBeenCalled();
  });

  it('booking: an inactive / foreign service → 404 unpriceable_booking', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([]); // provider_services lookup → none
    const res = await POST(
      jsonReq({ provider_id: 5, kind: 'booking', rail: 'mercadopago', amount_cents: 1, service_id: 999 }),
    );
    expect(res.status).toBe(404);
    expect((await res.json()).code).toBe('unpriceable_booking');
    expect(createCheckout).not.toHaveBeenCalled();
  });

  // ---- booking: transport fare path (source_ref "transport:<id>") ----
  it('booking/transport: prices from the owner transport_trips fare, ignoring the client amount', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([{ fare_amount: 45.5 }]) // transport_trips lookup (dollars)
      .mockResolvedValueOnce([]) // one-time source lock
      .mockResolvedValueOnce([]) // no earlier order for this trip
      .mockResolvedValueOnce([{ id: 32, amount_cents: 4550 }]); // INSERT orders
    createCheckout.mockResolvedValue({ payment: { id: 1 }, checkoutUrl: 'u' });

    const res = await POST(
      jsonReq({
        provider_id: 5,
        kind: 'booking',
        rail: 'mercadopago',
        amount_cents: 1, // tampered
        source_ref: 'transport:77',
      }),
    );
    expect(res.status).toBe(201);
    // Scoped to the parsed trip id + caller + provider.
    expect(sql.mock.calls[0]).toEqual(expect.arrayContaining([77, 7, 5]));
    expect(sql.mock.calls[3][0].join(' ')).toContain('INSERT INTO orders');
    expect(sql.mock.calls[3]).toEqual(expect.arrayContaining([4550])); // 45.50 → cents
    expect(sql.mock.calls[3]).not.toContain(1);
  });

  it('booking: no service and no fare reference → 400 pricing_not_configured', async () => {
    auth.mockResolvedValue(SESSION);
    const res = await POST(
      jsonReq({ provider_id: 5, kind: 'booking', rail: 'mercadopago', amount_cents: 10000 }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('pricing_not_configured');
    expect(sql).not.toHaveBeenCalled();
  });

  // ---- adoption_fee: priced from the listing ----
  it('adoption_fee: charges the SERVER listing fee, ignoring a tampered amount_cents', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([{ adoption_fee_cents: 12000 }]) // adoptable_listings lookup
      .mockResolvedValueOnce([]) // one-time source lock
      .mockResolvedValueOnce([]) // no earlier order for this listing
      .mockResolvedValueOnce([{ id: 40, amount_cents: 12000 }]); // INSERT orders
    createCheckout.mockResolvedValue({ payment: { id: 1 }, checkoutUrl: 'u' });

    const res = await POST(
      jsonReq({
        provider_id: 5,
        kind: 'adoption_fee',
        rail: 'mercadopago',
        amount_cents: 1, // tampered
        source_ref: 'adoption-listing-9',
      }),
    );
    expect(res.status).toBe(201);
    expect(sql.mock.calls[0]).toEqual(expect.arrayContaining([9, 5]));
    expect(sql.mock.calls[3][0].join(' ')).toContain('INSERT INTO orders');
    expect(sql.mock.calls[3]).toEqual(expect.arrayContaining([12000]));
    expect(sql.mock.calls[3]).not.toContain(1);
  });

  it('adoption_fee: a listing with no fee → 400 no_payment_required, no order', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ adoption_fee_cents: 0 }]);
    const res = await POST(
      jsonReq({ provider_id: 5, kind: 'adoption_fee', rail: 'mercadopago', amount_cents: 5000, source_ref: 'adoption-listing-9' }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('no_payment_required');
    expect(createCheckout).not.toHaveBeenCalled();
  });

  it('adoption_fee: unknown listing → 404 unpriceable_adoption', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([]);
    const res = await POST(
      jsonReq({ provider_id: 5, kind: 'adoption_fee', rail: 'mercadopago', amount_cents: 1, source_ref: 'adoption-listing-999' }),
    );
    expect(res.status).toBe(404);
    expect((await res.json()).code).toBe('unpriceable_adoption');
  });

  it('adoption_fee: no listing reference → 400 pricing_not_configured', async () => {
    auth.mockResolvedValue(SESSION);
    const res = await POST(
      jsonReq({ provider_id: 5, kind: 'adoption_fee', rail: 'mercadopago', amount_cents: 10000 }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('pricing_not_configured');
    expect(sql).not.toHaveBeenCalled();
  });

  // ---- subscription: LEAD-GEN ONLY (v1) — insurance has no in-app premium payment ----
  it('subscription: always rejected with not_available, no order (even with a valid ins ref)', async () => {
    auth.mockResolvedValue(SESSION);
    const res = await POST(
      jsonReq({
        provider_id: 5,
        kind: 'subscription',
        rail: 'mercadopago',
        amount_cents: 30000,
        source_ref: 'ins-3',
      }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('not_available');
    expect(sql).not.toHaveBeenCalled();
    expect(createCheckout).not.toHaveBeenCalled();
  });

  it('subscription: rejected even with no reference (no in-app charge path exists)', async () => {
    auth.mockResolvedValue(SESSION);
    const res = await POST(
      jsonReq({ provider_id: 5, kind: 'subscription', rail: 'mercadopago', amount_cents: 10000 }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('not_available');
    expect(sql).not.toHaveBeenCalled();
    expect(createCheckout).not.toHaveBeenCalled();
  });

  // ---- donation bounds ----
  it('donation: a valid amount is charged as-is', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([{ id: 20, amount_cents: 2500 }]);
    createCheckout.mockResolvedValue({ payment: { id: 1 }, checkoutUrl: 'u' });
    const res = await POST(jsonReq({ ...DONATION, amount_cents: 2500 }));
    expect(res.status).toBe(201);
    expect(sql.mock.calls[0]).toEqual(expect.arrayContaining([2500]));
  });

  it.each([
    ['zero', 0],
    ['negative', -1],
    ['non-integer', 12.5],
    ['over the cap', 5_000_001],
  ])('donation: %s amount → 400, no order', async (_label, amount_cents) => {
    auth.mockResolvedValue(SESSION);
    const res = await POST(jsonReq({ ...DONATION, amount_cents }));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe('invalid_amount');
    expect(sql).not.toHaveBeenCalled();
  });

  // ---- one-time sources: never a second payment for something already paid ----
  describe('already paid / open checkout (transport fare, adoption fee, prescription)', () => {
    const TRIP = { provider_id: 5, kind: 'booking', rail: 'mercadopago', source_ref: 'transport:77' };
    const esReq = (body) =>
      new Request('http://localhost/api/payments/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'accept-language': 'es-AR,es;q=0.9' },
        body: JSON.stringify(body),
      });

    it('a trip that is already paid → 409 already_paid in plain words, no order and no MercadoPago call', async () => {
      auth.mockResolvedValue(SESSION);
      sql
        .mockResolvedValueOnce([{ fare_amount: 45.5 }]) // fare
        .mockResolvedValueOnce([]) // lock
        .mockResolvedValueOnce([{ id: 88, status: 'paid', provider_id: 5, amount_cents: 4550, currency: 'ARS' }]);

      const res = await POST(esReq(TRIP));
      expect(res.status).toBe(409);
      const body = await res.json();
      expect(body.code).toBe('already_paid');
      expect(body.error).toBe('Esto ya está pagado. No se cobró nada de nuevo.');
      expect(body.message_en).toBe('This is already paid. Nothing was charged again.');
      expect(body.order_id).toBe(88);
      expect(createCheckout).not.toHaveBeenCalled();
      expect(sql.mock.calls.some((c) => c[0].join(' ').includes('INSERT INTO orders'))).toBe(false);
    });

    it('the earlier-order lookup is serialised per owner + source and scoped to the caller', async () => {
      auth.mockResolvedValue(SESSION);
      sql.mockResolvedValueOnce([{ fare_amount: 45.5 }]);
      createCheckout.mockResolvedValue({ payment: { id: 1 }, checkoutUrl: 'u' });
      await POST(jsonReq(TRIP));
      expect(sql.mock.calls[1][0].join(' ')).toContain('pg_advisory_xact_lock');
      expect(sql.mock.calls[1]).toContain('checkout:7:booking:transport:77');
      expect(sql.mock.calls[2][0].join(' ')).toContain('FROM orders o');
      expect(sql.mock.calls[2]).toEqual(expect.arrayContaining([7, 'booking', 'transport:77']));
    });

    it('an open checkout for the same trip is handed back: same order, same idempotency key, no second order', async () => {
      auth.mockResolvedValue(SESSION);
      sql
        .mockResolvedValueOnce([{ fare_amount: 45.5 }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          {
            id: 88, status: 'pending', provider_id: 5, amount_cents: 4550, currency: 'ARS',
            is_fresh: true, payment_idempotency_key: 'order-88',
          },
        ]);
      createCheckout.mockResolvedValue({ payment: { id: 3 }, checkoutUrl: 'https://mp/same' });

      const res = await POST(jsonReq(TRIP));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.reused).toBe(true);
      expect(body.order.id).toBe(88);
      expect(body.order).not.toHaveProperty('is_fresh');
      expect(body.checkoutUrl).toBe('https://mp/same');
      expect(createCheckout).toHaveBeenCalledWith(
        expect.objectContaining({ id: 88 }),
        { rail: 'mercadopago', idempotencyKey: 'order-88' },
      );
      expect(sql.mock.calls.some((c) => c[0].join(' ').includes('INSERT INTO orders'))).toBe(false);
    });

    it.each([
      ['older than a day', { is_fresh: false }],
      ['the fare changed since', { amount_cents: 3000 }],
    ])('an open checkout %s is not reused: a fresh order at the current price', async (_l, patch) => {
      auth.mockResolvedValue(SESSION);
      sql
        .mockResolvedValueOnce([{ fare_amount: 45.5 }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          { id: 88, status: 'pending', provider_id: 5, amount_cents: 4550, currency: 'ARS', is_fresh: true, ...patch },
        ])
        .mockResolvedValueOnce([{ id: 89, amount_cents: 4550 }]); // INSERT orders
      createCheckout.mockResolvedValue({ payment: { id: 4 }, checkoutUrl: 'u' });

      const res = await POST(jsonReq(TRIP));
      expect(res.status).toBe(201);
      expect(sql.mock.calls[3][0].join(' ')).toContain('INSERT INTO orders');
      expect(createCheckout).toHaveBeenCalledWith(expect.objectContaining({ id: 89 }), expect.anything());
    });

    it('an adoption fee already paid → 409; a DONATION to the same listing is never blocked', async () => {
      auth.mockResolvedValue(SESSION);
      sql
        .mockResolvedValueOnce([{ adoption_fee_cents: 12000 }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 50, status: 'paid' }]);
      const fee = await POST(
        jsonReq({ provider_id: 5, kind: 'adoption_fee', rail: 'mercadopago', source_ref: 'adoption-listing-9' }),
      );
      expect(fee.status).toBe(409);
      expect((await fee.json()).code).toBe('already_paid');

      vi.clearAllMocks();
      sql.mockResolvedValueOnce([{ id: 51, amount_cents: 500 }]);
      createCheckout.mockResolvedValue({ payment: { id: 1 }, checkoutUrl: 'u' });
      const gift = await POST(
        jsonReq({ provider_id: 5, kind: 'donation', rail: 'mercadopago', amount_cents: 500, source_ref: 'adoption-listing-9' }),
      );
      expect(gift.status).toBe(201);
      expect(sql.mock.calls.some((c) => c[0].join(' ').includes('pg_advisory_xact_lock'))).toBe(false);
    });

    it('a prescription order already paid → 409', async () => {
      auth.mockResolvedValue(SESSION);
      sql
        .mockResolvedValueOnce([{ price_cents: 3200 }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 60, status: 'paid' }]);
      const res = await POST(jsonReq({ provider_id: 5, kind: 'product', rail: 'mercadopago', source_ref: 'rxf-77' }));
      expect(res.status).toBe(409);
      expect(createCheckout).not.toHaveBeenCalled();
    });

    it('a service booking is a new purchase each time: no earlier-order check', async () => {
      auth.mockResolvedValue(SESSION);
      sql
        .mockResolvedValueOnce([{ payment_policy: 'full', price_cents: 8000, deposit_cents: null }])
        .mockResolvedValueOnce([{ id: 30, amount_cents: 8000 }]);
      createCheckout.mockResolvedValue({ payment: { id: 1 }, checkoutUrl: 'u' });
      const res = await POST(
        jsonReq({ provider_id: 5, kind: 'booking', rail: 'mercadopago', service_id: 9, source_ref: 'transport:77' }),
      );
      expect(res.status).toBe(201);
      expect(sql.mock.calls[1][0].join(' ')).toContain('INSERT INTO orders');
    });
  });
});
