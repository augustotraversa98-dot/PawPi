// payments/bookingPayment — one plain answer to "is this booking paid, and is the slot still mine?"
//
// A paid service is booked as: order (pending) → MercadoPago checkout → webhook flips the order to 'paid'. Until then
// the booking is 'requested' and holds the slot. Before this module an unpaid booking held the slot forever and showed
// as a vague "pending" to both sides. Now:
//   * the slot is HELD for BOOKING_PAYMENT_HOLD_MINUTES from when the booking was made;
//   * the MercadoPago preference for a booking expires at the same moment (createCheckout), so nobody can pay late
//     for a slot that was released;
//   * the busy-slot query (migration 0200) stops counting an unpaid booking once its hold is over.
//
// paymentState values (null only for a booking paid with walk credits):
//   'in_person' no online payment: the owner pays the business at the visit (most businesses). It is NOT paid yet,
//               says so plainly, and it is never released (there is nothing to wait for).
//   'paid'      the order is paid (webhook-verified)
//   'awaiting'  not paid yet, still inside the hold — the owner can still complete the payment
//   'expired'   not paid and the hold is over — the slot was released, nothing was charged
//   'failed'    MercadoPago declined / cancelled the payment — nothing was charged
//   'refunded'  paid and then refunded

export const BOOKING_PAYMENT_HOLD_MINUTES = 30;
const HOLD_MS = BOOKING_PAYMENT_HOLD_MINUTES * 60 * 1000;

export function holdExpiresAt(createdAt) {
  const t = createdAt ? new Date(createdAt).getTime() : NaN;
  return Number.isFinite(t) ? new Date(t + HOLD_MS).toISOString() : null;
}

export function bookingPaymentState({ order_id, order_status, created_at, pay_with_credit } = {}, now = Date.now()) {
  if (order_id == null) return pay_with_credit === true ? null : 'in_person';
  if (order_status === 'paid') return 'paid';
  if (order_status === 'refunded') return 'refunded';
  if (order_status === 'failed') return 'failed';
  const expires = holdExpiresAt(created_at);
  if (expires && new Date(expires).getTime() <= now) return 'expired';
  return 'awaiting';
}

// The MercadoPago Checkout Pro link for an existing preference, so an owner who closed the payment screen can
// finish paying inside the hold. Argentina (MLA) only, like the rest of the integration. Never built for a
// booking that isn't 'awaiting'.
export function checkoutUrlForPreference(preferenceId) {
  if (preferenceId == null || String(preferenceId).trim() === '') return null;
  return `https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=${encodeURIComponent(String(preferenceId))}`;
}

// Add payment_state / hold_expires_at / pay_url to a booking row that was read with order_status,
// payment_preference_id and created_at. Drops the two helper columns so they never reach a client by accident.
export function withBookingPayment(row, now = Date.now()) {
  const { payment_preference_id, ...rest } = row;
  const state = bookingPaymentState(rest, now);
  return {
    ...rest,
    payment_state: state,
    hold_expires_at: state === 'awaiting' ? holdExpiresAt(rest.created_at) : null,
    pay_url: state === 'awaiting' ? checkoutUrlForPreference(payment_preference_id) : null,
  };
}

// The business-side variant: payment_state + hold_expires_at only (no pay link — only the owner pays).
export function withBookingPaymentState(row, now = Date.now()) {
  const state = bookingPaymentState(row, now);
  return {
    ...row,
    payment_state: state,
    hold_expires_at: state === 'awaiting' ? holdExpiresAt(row.created_at) : null,
  };
}
