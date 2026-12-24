import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/app/api/utils/sql', () => ({ default: vi.fn() }));
vi.mock('@/app/api/utils/notify', () => ({
  safeNotifyIsolated: vi.fn(async () => 1),
  bookingNotifyBody: (f) => JSON.stringify(f),
}));
vi.mock('@/app/api/utils/email', () => ({ sendEmail: vi.fn(async () => ({ sent: true })) }));

import sql from '@/app/api/utils/sql';
import { safeNotifyIsolated } from '@/app/api/utils/notify';
import { sendEmail } from '@/app/api/utils/email';
import { releaseExpiredBookingHolds, resetBookingHoldsProbe, unpaidBookingEmail } from './bookingHolds';

const q = (strings) => strings.join('?');
const released = {
  appointment_id: 112, owner_user_id: 10, owner_email: 'owner@example.com', provider_name: 'Vet Krauss',
  service_name: 'Chequeos', appointment_date: '2026-12-21', appointment_time: '10:00:00', start_at: null,
};

function db({ fnExists = true, rows = [released], locale = 'es' } = {}) {
  sql.mockImplementation(async (strings) => {
    const text = q(strings);
    if (text.includes('to_regprocedure')) return [{ ok: fnExists }];
    if (text.includes('app_release_unpaid_booking_holds')) return rows;
    if (text.includes('app_recipient_locale')) return [{ locale }];
    throw new Error(`unexpected sql: ${text}`);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  resetBookingHoldsProbe();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('releaseExpiredBookingHolds', () => {
  it('does nothing before 0200 is applied (checked, never a failing statement)', async () => {
    db({ fnExists: false });
    expect(await releaseExpiredBookingHolds({ providerId: 3 })).toEqual({ released: 0 });
    expect(sql.mock.calls.some((c) => q(c[0]).includes('FROM app_release_unpaid_booking_holds'))).toBe(false);
  });

  it('releases for one provider and tells each owner by bell/push and email', async () => {
    db();
    expect(await releaseExpiredBookingHolds({ providerId: 3 })).toEqual({ released: 1 });
    const call = sql.mock.calls.find((c) => q(c[0]).includes('FROM app_release_unpaid_booking_holds'));
    expect(call[1]).toBe(3);
    expect(safeNotifyIsolated).toHaveBeenCalledWith(expect.objectContaining({
      recipient: 10, actor: null, type: 'booking_payment_expired', subjectRef: '112',
    }));
    expect(JSON.parse(safeNotifyIsolated.mock.calls[0][0].body)).toEqual({
      service: 'Chequeos', provider: 'Vet Krauss', date: '2026-12-21', time: '10:00',
    });
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      to: 'owner@example.com', subject: 'Tu reserva no se pagó',
    }));
  });

  it('no email address → bell/push only', async () => {
    db({ rows: [{ ...released, owner_email: null }] });
    await releaseExpiredBookingHolds();
    expect(safeNotifyIsolated).toHaveBeenCalledTimes(1);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('asks whether 0200 is applied once per process, not on every booking list (one round trip saved)', async () => {
    db({ rows: [] });
    await releaseExpiredBookingHolds();
    await releaseExpiredBookingHolds({ providerId: 3 });
    await releaseExpiredBookingHolds();
    const probes = sql.mock.calls.filter((c) => q(c[0]).includes('to_regprocedure'));
    expect(probes).toHaveLength(1);
  });

  it('keeps asking until 0200 is applied, then switches on by itself', async () => {
    db({ fnExists: false });
    expect(await releaseExpiredBookingHolds()).toEqual({ released: 0 });
    db();
    expect(await releaseExpiredBookingHolds()).toEqual({ released: 1 });
  });

  it('never throws (housekeeping must not fail the request that triggered it)', async () => {
    sql.mockRejectedValue(new Error('db down'));
    await expect(releaseExpiredBookingHolds()).resolves.toEqual({ released: 0 });
  });

  it('tells every owner in parallel, not one at a time (was a serial loop; multi-second p95 on callers with several released holds)', async () => {
    const rows = [
      { ...released, appointment_id: 1, owner_user_id: 10 },
      { ...released, appointment_id: 2, owner_user_id: 11 },
      { ...released, appointment_id: 3, owner_user_id: 12 },
    ];
    db({ rows });
    let inFlight = 0;
    let maxInFlight = 0;
    safeNotifyIsolated.mockImplementation(async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      return 1;
    });
    await releaseExpiredBookingHolds();
    expect(maxInFlight).toBeGreaterThan(1);
    expect(safeNotifyIsolated).toHaveBeenCalledTimes(3);
  });
});

describe('unpaidBookingEmail', () => {
  it('says plainly that nothing was charged and how to get a slot, EN + ES', () => {
    const en = unpaidBookingEmail('en', { service: 'Checkup', provider: 'Vet Krauss', date: '2026-12-21', time: '10:00' });
    expect(en.subject).toBe('Your booking was not paid');
    expect(en.text).toContain('Checkup with Vet Krauss on 2026-12-21 10:00');
    expect(en.text).toContain('Nothing was charged');
    const es = unpaidBookingEmail('es', { service: null, provider: null, date: null, time: null });
    expect(es.text).toContain('No recibimos el pago de tu reserva,');
    expect(es.text).toContain('No se cobró nada');
  });
});
