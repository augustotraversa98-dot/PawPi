import { describe, it, expect, vi, beforeEach } from 'vitest';

// PATCH /api/providers/[id]/bookings/[appointmentId] — confirm/decline/cancel/
// assign one booking. OPERATIONAL: ANY active staff (ALL_PROVIDER_ROLES). auth()
// and `sql` are mocked at the module boundary; resolveUserId and
// requireProviderRole run for real against the mocked sql. The sql call order per
// request is: 1) profile lookup, 2) membership, 3) load current booking,
// [4) assignee active-staff check], last) the UPDATE.

import { PATCH } from './route';
import { auth } from '@/auth';
import sql from '@/app/api/utils/sql';
import { refund } from '@/app/api/utils/payments';

vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/app/api/utils/sql', () => ({ default: vi.fn(), getActiveTx: () => null, runWithTx: (_tx, fn) => fn() }));
vi.mock('@/app/api/utils/payments', () => ({ refund: vi.fn() }));

const SESSION = { user: { id: 42 }, expires: '9999999999' };
const PROFILE_ROW = { id: 7, auth_user_id: 42 };
const ACTIVE_MEMBERSHIP = { id: 1, role: 'staff', status: 'active' };
const PARAMS = { params: { id: '100', appointmentId: '55' } };

const lastCall = () => sql.mock.calls[sql.mock.calls.length - 1];
const lastQueryText = () => (lastCall()?.[0] ?? []).join(' ');
const lastValues = () => lastCall()?.slice(1) ?? [];

// The owner notification a lifecycle change emits via safeNotify (0080). Existing tests
// load a booking row WITHOUT owner_user_id, so safeNotify guards out (no app_notify call)
// and their lastCall assertions keep pointing at the UPDATE.
const notifyCall = () =>
  sql.mock.calls.find((c) => (c?.[0] ?? []).join(' ').includes('app_notify'));
const notifyValues = () => notifyCall()?.slice(1) ?? [];

const patchReq = (body) =>
  new Request('http://localhost/api/providers/100/bookings/55', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

// Standard auth+membership prefix; remaining args are the per-test sql results.
const arrange = (...rest) => {
  auth.mockResolvedValue(SESSION);
  sql
    .mockResolvedValueOnce([PROFILE_ROW]) // profile
    .mockResolvedValueOnce([ACTIVE_MEMBERSHIP]); // membership
  for (const r of rest) sql.mockResolvedValueOnce(r);
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('PATCH /api/providers/[id]/bookings/[appointmentId]', () => {
  it('401 when unauthenticated', async () => {
    auth.mockResolvedValue(null);
    const res = await PATCH(patchReq({ action: 'confirm' }), PARAMS);
    expect(res.status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it('non-staff → 403', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PROFILE_ROW]) // profile
      .mockResolvedValueOnce([]); // no active membership

    const res = await PATCH(patchReq({ action: 'confirm' }), PARAMS);
    expect(res.status).toBe(403);
  });

  it('unknown action → 400, no booking load', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PROFILE_ROW])
      .mockResolvedValueOnce([ACTIVE_MEMBERSHIP]);

    const res = await PATCH(patchReq({ action: 'bogus' }), PARAMS);
    expect(res.status).toBe(400);
    expect(sql).toHaveBeenCalledTimes(2); // never reached the booking load
  });

  it("another provider's appointment id → 404", async () => {
    arrange([]); // booking load: no row scoped to this provider
    const res = await PATCH(patchReq({ action: 'confirm' }), PARAMS);
    expect(res.status).toBe(404);
  });

  // ---- confirm ----
  it('confirm: requested → confirmed, reminder_enabled/status NOT written', async () => {
    arrange(
      [{ id: 55, booking_status: 'requested', status: 'scheduled' }], // load
      [{ id: 55, booking_status: 'confirmed' }], // update
    );

    const res = await PATCH(patchReq({ action: 'confirm' }), PARAMS);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      booking: { id: 55, booking_status: 'confirmed' },
    });

    const text = lastQueryText();
    expect(text).toContain('UPDATE vet_appointments');
    expect(text).toContain('booking_status');
    expect(lastValues()).toContain('confirmed');
    // CONFIRM must not touch the reminder engine or the lifecycle status column.
    expect(text).not.toContain('reminder_enabled');
    // No standalone `status` write (booking_status excluded from the check).
    expect(text.replace(/booking_status/g, '')).not.toContain('status');
    // Scoped to both ids (cross-provider isolation on the write).
    expect(lastValues()).toContain('55');
    expect(lastValues()).toContain('100');
  });

  it('confirm on a confirmed booking → 409', async () => {
    arrange([{ id: 55, booking_status: 'confirmed', status: 'scheduled' }]);
    const res = await PATCH(patchReq({ action: 'confirm' }), PARAMS);
    expect(res.status).toBe(409);
  });

  // ---- confirm PAYMENT GATE (pay-before-accept): a booking that carries an order_id
  //      cannot be confirmed until its order is 'paid'. Free / pay-in-person bookings
  //      (no order_id) are unaffected. ----
  it('confirm: paid booking (order_id, order paid) → confirmed', async () => {
    arrange(
      [{ id: 55, booking_status: 'requested', status: 'scheduled', order_id: 900 }], // load
      [{ status: 'paid' }], // order lookup — settled
      [{ id: 55, booking_status: 'confirmed' }], // update
    );
    const res = await PATCH(patchReq({ action: 'confirm' }), PARAMS);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ booking: { id: 55, booking_status: 'confirmed' } });
    // The UPDATE actually ran (last query), proving the gate let it through.
    expect(lastQueryText()).toContain('UPDATE vet_appointments');
    expect(lastValues()).toContain('confirmed');
  });

  it('confirm: unpaid booking (order pending) → 409 reason=unpaid, NO write', async () => {
    arrange(
      [{ id: 55, booking_status: 'requested', status: 'scheduled', order_id: 900 }], // load
      [{ status: 'pending' }], // order lookup — not settled
    );
    const res = await PATCH(patchReq({ action: 'confirm' }), PARAMS);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.reason).toBe('unpaid');
    expect(body.payment_status).toBe('pending');
    // Gate ran BEFORE any UPDATE — the last query is the order lookup, not a write.
    expect(lastQueryText()).toContain('FROM orders');
    expect(lastQueryText()).not.toContain('UPDATE vet_appointments');
  });

  it('confirm: booking whose order row is missing → 409 (never confirm an unpaid one)', async () => {
    arrange(
      [{ id: 55, booking_status: 'requested', status: 'scheduled', order_id: 900 }], // load
      [], // order lookup — no row
    );
    const res = await PATCH(patchReq({ action: 'confirm' }), PARAMS);
    expect(res.status).toBe(409);
    expect((await res.json()).reason).toBe('unpaid');
  });

  it('confirm: free/pay-in-person booking (no order_id) confirms without an order lookup', async () => {
    arrange(
      [{ id: 55, booking_status: 'requested', status: 'scheduled', order_id: null }], // load
      [{ id: 55, booking_status: 'confirmed' }], // update (no order lookup in between)
    );
    const res = await PATCH(patchReq({ action: 'confirm' }), PARAMS);
    expect(res.status).toBe(200);
    // Exactly: profile, membership, load, update — 4 queries, no `FROM orders` gate.
    expect(sql).toHaveBeenCalledTimes(4);
    expect(lastQueryText()).toContain('UPDATE vet_appointments');
  });

  it('confirm + assign: assigns active staff while confirming', async () => {
    arrange(
      [{ id: 55, booking_status: 'requested', status: 'scheduled' }], // load
      [{ id: 2 }], // assignee is active staff
      [{ id: 55, booking_status: 'confirmed', staff_user_id: 8 }], // update
    );

    const res = await PATCH(
      patchReq({ action: 'confirm', staffUserId: 8 }),
      PARAMS,
    );
    expect(res.status).toBe(200);

    const text = lastQueryText();
    expect(text).toContain('booking_status');
    expect(text).toContain('staff_user_id');
    expect(lastValues()).toContain('confirmed');
    expect(lastValues()).toContain(8);
    expect(text).not.toContain('reminder_enabled');
  });

  // ---- decline ----
  it('decline: requested → declined sets status=cancelled AND reminder_enabled=false', async () => {
    arrange(
      [{ id: 55, booking_status: 'requested', status: 'scheduled' }], // load
      [], // telehealth session cancel (cascade)
      [{ id: 55, booking_status: 'declined' }], // update
    );

    const res = await PATCH(patchReq({ action: 'decline' }), PARAMS);
    expect(res.status).toBe(200);

    const text = lastQueryText();
    expect(text).toContain('booking_status');
    expect(text).toContain('status');
    expect(text).toContain('reminder_enabled');
    const values = lastValues();
    expect(values).toContain('declined'); // booking_status
    expect(values).toContain('cancelled'); // lifecycle status
    expect(values).toContain(false); // reminder_enabled
  });

  it('decline cancels the linked telehealth session (still-open sessions → cancelled)', async () => {
    arrange(
      [{ id: 55, booking_status: 'requested', status: 'scheduled' }], // load
      [], // telehealth session cancel (cascade)
      [{ id: 55, booking_status: 'declined' }], // update
    );

    const res = await PATCH(patchReq({ action: 'decline' }), PARAMS);
    expect(res.status).toBe(200);

    // A dedicated UPDATE on telehealth_sessions ran, scoped to this booking + only still-open
    // sessions, setting status='cancelled'.
    const sessionCall = sql.mock.calls.find((c) =>
      (c[0] ?? []).join(' ').includes('telehealth_sessions'),
    );
    expect(sessionCall).toBeTruthy();
    const text = (sessionCall[0] ?? []).join(' ');
    expect(text).toContain('UPDATE telehealth_sessions');
    expect(text).toContain("status IN ('scheduled', 'in_progress')");
    const values = sessionCall.slice(1);
    expect(values).toContain('cancelled');
    expect(values).toContain('55'); // linked by booking_id = appointmentId
  });

  describe('refund (business refunds a cancelled, paid booking)', () => {
    it('refunds the approved payment of a customer-cancelled booking', async () => {
      arrange(
        [{ id: 55, booking_status: 'confirmed', status: 'cancelled', order_id: 900 }], // load
        [{ id: 5, order_id: 900, status: 'approved', rail: 'mercadopago' }], // approved payment
      );
      refund.mockResolvedValueOnce({ status: 'refunded' });
      const res = await PATCH(patchReq({ action: 'refund' }), PARAMS);
      expect(res.status).toBe(200);
      expect(refund).toHaveBeenCalledWith(expect.objectContaining({ id: 5 }));
      expect((await res.json()).refund).toEqual({ refunded: true, payment_id: 5 });
    });

    it('a live (not cancelled) booking cannot be refunded → 409', async () => {
      arrange([{ id: 55, booking_status: 'confirmed', status: 'scheduled', order_id: 900 }]);
      const res = await PATCH(patchReq({ action: 'refund' }), PARAMS);
      expect(res.status).toBe(409);
      expect((await res.json()).code).toBe('refund_not_cancelled');
      expect(refund).not.toHaveBeenCalled();
    });

    it('nothing paid online → 409 nothing_to_refund', async () => {
      arrange([{ id: 55, booking_status: 'cancelled', status: 'cancelled', order_id: null }]);
      const res = await PATCH(patchReq({ action: 'refund' }), PARAMS);
      expect(res.status).toBe(409);
      expect((await res.json()).code).toBe('nothing_to_refund');
    });

    it('a rail failure answers 502 refund_failed', async () => {
      arrange(
        [{ id: 55, booking_status: 'cancelled', status: 'cancelled', order_id: 900 }],
        [{ id: 5, order_id: 900, status: 'approved', rail: 'mercadopago' }],
      );
      refund.mockRejectedValueOnce(new Error('MP down'));
      const res = await PATCH(patchReq({ action: 'refund' }), PARAMS);
      expect(res.status).toBe(502);
      expect((await res.json()).code).toBe('refund_failed');
    });
  });

  it('decline on a non-requested booking → 409', async () => {
    arrange([{ id: 55, booking_status: 'confirmed', status: 'scheduled' }]);
    const res = await PATCH(patchReq({ action: 'decline' }), PARAMS);
    expect(res.status).toBe(409);
  });

  it('decline: a PAID booking (approved payment on the order) is auto-refunded', async () => {
    arrange(
      [{ id: 55, booking_status: 'requested', status: 'scheduled', order_id: 900 }], // load
      [], // telehealth session cancel (cascade)
      [{ id: 55, booking_status: 'declined' }], // update
      [{ id: 5, order_id: 900, status: 'approved', rail: 'mercadopago' }], // approved payment
    );
    refund.mockResolvedValueOnce({ status: 'refunded' });

    const res = await PATCH(patchReq({ action: 'decline' }), PARAMS);
    expect(res.status).toBe(200);
    expect(refund).toHaveBeenCalledTimes(1);
    const body = await res.json();
    expect(body.refund).toEqual({ refunded: true, payment_id: 5 });
  });

  it('decline: an UNPAID booking with an order (no approved payment) refunds nothing', async () => {
    arrange(
      [{ id: 55, booking_status: 'requested', status: 'scheduled', order_id: 900 }], // load
      [], // telehealth session cancel (cascade)
      [{ id: 55, booking_status: 'declined' }], // update
      [], // no approved payment
    );

    const res = await PATCH(patchReq({ action: 'decline' }), PARAMS);
    expect(res.status).toBe(200);
    expect(refund).not.toHaveBeenCalled();
    expect((await res.json()).refund).toBeNull();
  });

  it('decline: a refund FAILURE still declines the booking (best-effort, flagged)', async () => {
    arrange(
      [{ id: 55, booking_status: 'requested', status: 'scheduled', order_id: 900 }], // load
      [], // telehealth session cancel (cascade)
      [{ id: 55, booking_status: 'declined' }], // update
      [{ id: 5, order_id: 900, status: 'approved', rail: 'mercadopago' }], // approved payment
    );
    refund.mockRejectedValueOnce(new Error('MP unreachable'));

    const res = await PATCH(patchReq({ action: 'decline' }), PARAMS);
    expect(res.status).toBe(200); // decline is NOT blocked by a refund error
    const body = await res.json();
    expect(body.booking).toBeTruthy();
    expect(body.refund).toEqual({ refunded: false, refund_error: 'MP unreachable' });
  });

  // ---- cancel ----
  it('cancel: confirmed → cancelled sets status=cancelled + reminder_enabled=false', async () => {
    arrange(
      [{ id: 55, booking_status: 'confirmed', status: 'scheduled' }], // load
      [], // telehealth session cancel (cascade)
      [{ id: 55, booking_status: 'cancelled' }], // update
    );

    const res = await PATCH(patchReq({ action: 'cancel' }), PARAMS);
    expect(res.status).toBe(200);

    const values = lastValues();
    expect(values).toContain('cancelled'); // booking_status AND status both 'cancelled'
    expect(values).toContain(false); // reminder_enabled
    expect(lastQueryText()).toContain('reminder_enabled');
  });

  it('cancel cancels the linked telehealth session', async () => {
    arrange(
      [{ id: 55, booking_status: 'confirmed', status: 'scheduled' }], // load
      [], // telehealth session cancel (cascade)
      [{ id: 55, booking_status: 'cancelled' }], // update
    );

    const res = await PATCH(patchReq({ action: 'cancel' }), PARAMS);
    expect(res.status).toBe(200);
    const sessionCall = sql.mock.calls.find((c) =>
      (c[0] ?? []).join(' ').includes('telehealth_sessions'),
    );
    expect(sessionCall).toBeTruthy();
    expect((sessionCall[0] ?? []).join(' ')).toContain('UPDATE telehealth_sessions');
    expect(sessionCall.slice(1)).toContain('cancelled');
  });

  it('confirm/complete do NOT touch the telehealth session', async () => {
    arrange(
      [{ id: 55, booking_status: 'requested', status: 'scheduled', order_id: null }], // load
      [{ id: 55, booking_status: 'confirmed' }], // update
    );
    const res = await PATCH(patchReq({ action: 'confirm' }), PARAMS);
    expect(res.status).toBe(200);
    const sessionCall = sql.mock.calls.find((c) =>
      (c[0] ?? []).join(' ').includes('telehealth_sessions'),
    );
    expect(sessionCall).toBeFalsy();
  });

  // ---- complete (ticket 2.4) ----
  it('complete: confirmed → completed sets lifecycle status=completed (powers reviews)', async () => {
    arrange(
      [{ id: 55, booking_status: 'confirmed', status: 'scheduled' }], // load
      [{ id: 55, booking_status: 'completed', status: 'completed' }], // update
    );

    const res = await PATCH(patchReq({ action: 'complete' }), PARAMS);
    expect(res.status).toBe(200);

    const values = lastValues();
    expect(values).toContain('completed'); // booking_status AND status both 'completed'
    expect(values).toContain(false); // reminder_enabled stopped
    const text = lastQueryText();
    expect(text).toContain('status =');
    expect(text).toContain('reminder_enabled');
  });

  it('complete on a non-confirmed booking → 409', async () => {
    arrange([{ id: 55, booking_status: 'requested', status: 'scheduled' }]);
    const res = await PATCH(patchReq({ action: 'complete' }), PARAMS);
    expect(res.status).toBe(409);
  });

  // ---- assign ----
  it('assign: sets staff_user_id when assignee is active staff', async () => {
    arrange(
      [{ id: 55, booking_status: 'requested', status: 'scheduled' }], // load
      [{ id: 2 }], // assignee active staff
      [{ id: 55, staff_user_id: 8 }], // update
    );

    const res = await PATCH(
      patchReq({ action: 'assign', staffUserId: 8 }),
      PARAMS,
    );
    expect(res.status).toBe(200);

    const text = lastQueryText();
    expect(text).toContain('staff_user_id');
    expect(lastValues()).toContain(8);
  });

  it('assign to a non-active-staff user → 400', async () => {
    arrange(
      [{ id: 55, booking_status: 'requested', status: 'scheduled' }], // load
      [], // assignee is NOT active staff of this provider
    );

    const res = await PATCH(
      patchReq({ action: 'assign', staffUserId: 999 }),
      PARAMS,
    );
    expect(res.status).toBe(400);
  });

  it('assign without staffUserId → 400', async () => {
    arrange([{ id: 55, booking_status: 'requested', status: 'scheduled' }]);
    const res = await PATCH(patchReq({ action: 'assign' }), PARAMS);
    expect(res.status).toBe(400);
  });

  it('assign on a cancelled booking → 409 (illegal transition)', async () => {
    arrange([{ id: 55, booking_status: 'cancelled', status: 'cancelled' }]);
    const res = await PATCH(
      patchReq({ action: 'assign', staffUserId: 8 }),
      PARAMS,
    );
    expect(res.status).toBe(409);
  });

  // ── Owner notification on a lifecycle change (0080) ──────────────────────────
  // The acting staff member (userId 7 via resolveUserId) notifies the booking OWNER
  // (a DIFFERENT user), deep-linking to the summary (subject_ref = appointment id).
  describe('owner notification (0080)', () => {
    // Loaded booking row now carries owner_user_id + provider/service context.
    const LOADED = {
      id: 55,
      booking_status: 'requested',
      status: 'scheduled',
      order_id: null,
      owner_user_id: 33,
      appointment_date: '2026-07-01',
      appointment_time: '09:00',
      provider_name: 'Happy Vet',
      service_name: 'Checkup',
    };

    it('confirm notifies the owner: booking_confirmed, actor=staff, subject_ref=id', async () => {
      arrange(
        [LOADED], // load (has owner_user_id)
        [{ id: 55, booking_status: 'confirmed' }], // update
      );
      const res = await PATCH(patchReq({ action: 'confirm' }), PARAMS);
      expect(res.status).toBe(200);

      expect(notifyCall()).toBeTruthy();
      const values = notifyValues();
      expect(values).toContain(33); // recipient = owner
      expect(values).toContain(7); // actor = acting staff
      expect(values).toContain('booking_confirmed');
      expect(values).toContain('55'); // subject_ref = appointment id
    });

    it('decline notifies the owner: booking_declined', async () => {
      arrange(
        [LOADED], // load
        [], // telehealth session cascade
        [{ id: 55, booking_status: 'declined' }], // update
      );
      const res = await PATCH(patchReq({ action: 'decline' }), PARAMS);
      expect(res.status).toBe(200);

      expect(notifyCall()).toBeTruthy();
      const values = notifyValues();
      expect(values).toContain(33);
      expect(values).toContain(7);
      expect(values).toContain('booking_declined');
    });

    it('cancel notifies the owner: booking_cancelled', async () => {
      arrange(
        [{ ...LOADED, booking_status: 'confirmed' }], // load (confirmed → cancellable)
        [], // telehealth session cascade
        [{ id: 55, booking_status: 'cancelled' }], // update
      );
      const res = await PATCH(patchReq({ action: 'cancel' }), PARAMS);
      expect(res.status).toBe(200);

      expect(notifyCall()).toBeTruthy();
      const values = notifyValues();
      expect(values).toContain(33);
      expect(values).toContain(7);
      expect(values).toContain('booking_cancelled');
    });

    it('complete does NOT notify (only confirm/decline/cancel do)', async () => {
      arrange(
        [{ ...LOADED, booking_status: 'confirmed' }], // load
        [{ id: 55, booking_status: 'completed', status: 'completed' }], // update
      );
      const res = await PATCH(patchReq({ action: 'complete' }), PARAMS);
      expect(res.status).toBe(200);
      expect(notifyCall()).toBeUndefined();
    });
  });

  describe('reschedule (drag on the business calendar)', () => {
    const LIVE = {
      id: 55,
      booking_status: 'confirmed',
      status: 'scheduled',
      order_id: null,
      owner_user_id: 3,
      appointment_date: '2026-06-16',
      appointment_time: '12:00:00',
      start_at: new Date('2026-06-16T15:00:00.000Z'),
      end_at: new Date('2026-06-16T15:30:00.000Z'),
      provider_name: 'Northside Vet',
      provider_time_zone: 'America/Argentina/Buenos_Aires',
      service_name: 'Checkup',
    };
    const move = { action: 'reschedule', start_at: '2026-06-17T16:00:00.000Z', end_at: '2026-06-17T16:45:00.000Z' };
    const updateCall = () =>
      sql.mock.calls.find((c) => (c?.[0] ?? []).join(' ').includes('SET start_at'));

    it('moves start/end and the provider-local date/time, then tells the owner', async () => {
      arrange([LIVE], [{ id: 55 }], [{ id: 900 }]);
      const res = await PATCH(patchReq(move), PARAMS);
      expect(res.status).toBe(200);
      const v = updateCall().slice(1);
      expect(v.slice(0, 4)).toEqual([
        '2026-06-17T16:00:00.000Z',
        '2026-06-17T16:45:00.000Z',
        '2026-06-17',
        '13:00:00',
      ]);
      expect((updateCall()[0] ?? []).join(' ')).toContain("booking_status IN ('requested', 'confirmed')");
      const n = notifyValues();
      expect(n[0]).toBe(3); // recipient = the owner
      expect(n[2]).toBe('booking_rescheduled');
      expect(JSON.parse(n[4])).toEqual({
        service: 'Checkup',
        provider: 'Northside Vet',
        date: '2026-06-17',
        time: '13:00:00',
      });
    });

    it('a completed booking cannot be moved', async () => {
      arrange([{ ...LIVE, booking_status: 'completed', status: 'completed' }]);
      const res = await PATCH(patchReq(move), PARAMS);
      expect(res.status).toBe(409);
      expect(updateCall()).toBeUndefined();
    });

    it('400 for a missing or backwards time', async () => {
      arrange([LIVE]);
      const res = await PATCH(patchReq({ ...move, end_at: '2026-06-17T15:00:00.000Z' }), PARAMS);
      expect(res.status).toBe(400);
      expect((await res.json()).code).toBe('end_before_start');
    });

    it('the double-booking guard answers 409 slot_taken', async () => {
      arrange([LIVE]);
      sql.mockRejectedValueOnce(Object.assign(new Error('duplicate key'), { code: '23505' }));
      const res = await PATCH(patchReq(move), PARAMS);
      expect(res.status).toBe(409);
      expect((await res.json()).code).toBe('slot_taken');
      expect(notifyCall()).toBeUndefined();
    });

    it('a booking that changed meanwhile → 409 booking_changed, no notification', async () => {
      arrange([LIVE], []);
      const res = await PATCH(patchReq(move), PARAMS);
      expect(res.status).toBe(409);
      expect(notifyCall()).toBeUndefined();
    });
  });
});
