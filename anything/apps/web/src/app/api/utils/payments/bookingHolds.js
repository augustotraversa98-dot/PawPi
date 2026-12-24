import sql from '@/app/api/utils/sql';
import { renderBrandedEmail } from '@/app/api/utils/email/layout';
import { safeNotifyIsolated, bookingNotifyBody } from '@/app/api/utils/notify';
import { sendEmail } from '@/app/api/utils/email';
import { BOOKING_PAYMENT_HOLD_MINUTES } from './bookingPayment';

// An unpaid booking holds its slot for BOOKING_PAYMENT_HOLD_MINUTES. Once that is over (or the payment failed), the
// booking is cancelled in the database (0200 app_release_unpaid_booking_holds, once per booking even under concurrent
// callers) and the owner is told clearly on every channel we have: the bell, the phone and an email.
//
// Called opportunistically where it matters (a new booking for that provider, the business opening its bookings, the
// owner opening their activity) and by the daily cron as a backstop. NEVER throws: releasing is housekeeping, it must
// not fail the request that triggered it. Before 0200 is applied it does nothing (checked first, because a failed
// statement would abort the caller's transaction).
//
// The 0200 probe costs a database round trip, and this runs before the owner's and the business's booking lists are
// read. A positive answer is cached for the life of the process (the function does not go away); a negative one is
// asked again next time, so the release switches on by itself once 0200 is applied.
let holdsReleaseReady = false;

async function holdsReleaseSupported() {
  if (holdsReleaseReady) return true;
  const [fn] = await sql`
    SELECT to_regprocedure('app_release_unpaid_booking_holds(integer)') IS NOT NULL AS ok
  `;
  holdsReleaseReady = fn?.ok === true;
  return holdsReleaseReady;
}

/** Test seam: forget the cached 0200 probe. */
export function resetBookingHoldsProbe() {
  holdsReleaseReady = false;
}

export async function releaseExpiredBookingHolds({ providerId = null } = {}) {
  try {
    if (!(await holdsReleaseSupported())) return { released: 0 };
    const rows = await sql`SELECT * FROM app_release_unpaid_booking_holds(${providerId ?? null}::int)`;
    // Tell every owner in parallel, not one at a time: each tellOwner does a notify write, a
    // locale lookup and an outbound email, so a serial loop over N released holds made whichever
    // caller triggered this wait N times longer than it needed to (seen as multi-second p95 on
    // /api/me/bookings, which calls this un-scoped — across ALL providers — before every read).
    await Promise.all(rows.map(tellOwner));
    return { released: rows.length };
  } catch (error) {
    console.error('[bookingHolds] release failed (non-fatal):', error?.message);
    return { released: 0 };
  }
}

async function tellOwner(row) {
  const date = row.appointment_date ? String(row.appointment_date instanceof Date
    ? row.appointment_date.toISOString().slice(0, 10)
    : row.appointment_date).slice(0, 10) : null;
  const time = row.appointment_time ? String(row.appointment_time).slice(0, 5) : null;
  await safeNotifyIsolated({
    recipient: row.owner_user_id,
    actor: null,
    type: 'booking_payment_expired',
    subjectRef: String(row.appointment_id),
    body: bookingNotifyBody({ service: row.service_name, provider: row.provider_name, date, time }),
  });
  if (!row.owner_email) return;
  const locale = await recipientLocale(row.owner_user_id);
  const { subject, text, html } = unpaidBookingEmail(locale, {
    service: row.service_name,
    provider: row.provider_name,
    date,
    time,
  });
  await sendEmail({ to: row.owner_email, subject, text, html });
}

async function recipientLocale(userId) {
  try {
    const rows = await sql`SELECT app_recipient_locale(${userId}) AS locale`;
    return rows?.[0]?.locale === 'en' ? 'en' : 'es';
  } catch {
    return 'es';
  }
}

/** Plain bilingual email for a booking whose payment hold ran out. Pure. */
export function unpaidBookingEmail(locale, { service, provider, date, time }) {
  const when = [date, time].filter(Boolean).join(' ');
  if (locale === 'en') {
    const what = [service || 'your booking', provider ? `with ${provider}` : null, when ? `on ${when}` : null]
      .filter(Boolean)
      .join(' ');
    const lead = `We didn't receive the payment for ${what}, so we released the time after ${BOOKING_PAYMENT_HOLD_MINUTES} minutes.`;
    const next = 'Nothing was charged. To keep a slot, open PawPi and book again.';
    return {
      subject: 'Your booking was not paid',
      text: `${lead}\n\n${next}\n\n— PawPi`,
      html: renderBrandedEmail({ lang: 'en', preheader: next, heading: 'Your booking was not paid', blocks: [{ p: lead }, { p: next }] }).html,
    };
  }
  const what = [service || 'tu reserva', provider ? `con ${provider}` : null, when ? `el ${when}` : null]
    .filter(Boolean)
    .join(' ');
  const lead = `No recibimos el pago de ${what}, así que liberamos el horario después de ${BOOKING_PAYMENT_HOLD_MINUTES} minutos.`;
  const next = 'No se cobró nada. Para asegurar un turno, abrí PawPi y reservá de nuevo.';
  return {
    subject: 'Tu reserva no se pagó',
    text: `${lead}\n\n${next}\n\n— PawPi`,
    html: renderBrandedEmail({ lang: 'es', preheader: next, heading: 'Tu reserva no se pagó', blocks: [{ p: lead }, { p: next }] }).html,
  };
}
