import { describe, it, expect } from 'vitest';
import {
  BOOKING_PAYMENT_HOLD_MINUTES,
  bookingPaymentState,
  holdExpiresAt,
  checkoutUrlForPreference,
  withBookingPayment,
  withBookingPaymentState,
} from './bookingPayment';

const NOW = Date.parse('2026-12-12T04:00:00.000Z');
const minsAgo = (m) => new Date(NOW - m * 60 * 1000).toISOString();

describe('bookingPaymentState', () => {
  it('no order → in_person (pays at the visit, never released); walk credits → null', () => {
    expect(bookingPaymentState({ order_id: null }, NOW)).toBe('in_person');
    expect(bookingPaymentState({ order_id: null, pay_with_credit: true }, NOW)).toBeNull();
  });
  it('paid / refunded / failed come straight from the order', () => {
    expect(bookingPaymentState({ order_id: 1, order_status: 'paid', created_at: minsAgo(90) }, NOW)).toBe('paid');
    expect(bookingPaymentState({ order_id: 1, order_status: 'refunded', created_at: minsAgo(1) }, NOW)).toBe('refunded');
    expect(bookingPaymentState({ order_id: 1, order_status: 'failed', created_at: minsAgo(1) }, NOW)).toBe('failed');
  });
  it('pending inside the hold → awaiting; at/after the hold → expired', () => {
    expect(bookingPaymentState({ order_id: 1, order_status: 'pending', created_at: minsAgo(29) }, NOW)).toBe('awaiting');
    expect(
      bookingPaymentState({ order_id: 1, order_status: 'pending', created_at: minsAgo(BOOKING_PAYMENT_HOLD_MINUTES) }, NOW),
    ).toBe('expired');
  });
});

describe('helpers', () => {
  it('holdExpiresAt adds the hold; garbage → null', () => {
    expect(holdExpiresAt('2026-12-12T04:00:00.000Z')).toBe('2026-12-12T04:30:00.000Z');
    expect(holdExpiresAt(null)).toBeNull();
  });
  it('checkoutUrlForPreference builds the Checkout Pro link, or null', () => {
    expect(checkoutUrlForPreference('123-abc')).toBe(
      'https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=123-abc',
    );
    expect(checkoutUrlForPreference(null)).toBeNull();
  });
  it('withBookingPayment gives a pay link only while awaiting and drops the helper column', () => {
    const awaiting = withBookingPayment(
      { id: 1, order_id: 5, order_status: 'pending', created_at: minsAgo(5), payment_preference_id: 'p' },
      NOW,
    );
    expect(awaiting.pay_url).toContain('pref_id=p');
    expect(awaiting.hold_expires_at).toBe(holdExpiresAt(minsAgo(5)));
    expect(awaiting).not.toHaveProperty('payment_preference_id');
    const paid = withBookingPayment(
      { id: 1, order_id: 5, order_status: 'paid', created_at: minsAgo(5), payment_preference_id: 'p' },
      NOW,
    );
    expect(paid.pay_url).toBeNull();
    expect(paid.hold_expires_at).toBeNull();
  });
  it('withBookingPaymentState never adds a pay link (business side)', () => {
    const row = withBookingPaymentState({ id: 1, order_id: 5, order_status: 'pending', created_at: minsAgo(5) }, NOW);
    expect(row.payment_state).toBe('awaiting');
    expect(row).not.toHaveProperty('pay_url');
  });
});
