import { describe, it, expect, vi, beforeEach } from 'vitest';

// GET /api/providers/[id]/bookings — the provider's booking INBOX.
// OPERATIONAL read: ANY active staff (ALL_PROVIDER_ROLES). Returns this
// provider's non-deleted vet_appointments joined with booking CONTEXT ONLY (pet
// name, owner display name, service name) — NO medical tables. auth() and `sql`
// are mocked at the module boundary like the 4a–6a route tests; resolveUserId and
// requireProviderRole run for real against the mocked sql.

import { withBookingPaymentState } from '@/app/api/utils/payments/bookingPayment';
import { GET } from './route';
import { auth } from '@/auth';
import sql from '@/app/api/utils/sql';

vi.mock('@/app/api/utils/payments/bookingHolds', () => ({
  releaseExpiredBookingHolds: vi.fn(async () => ({ released: 0 })),
}));
vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/app/api/utils/sql', () => ({ default: vi.fn() }));

const SESSION = { user: { id: 42 }, expires: '9999999999' };
const PROFILE_ROW = { id: 7, auth_user_id: 42 };
const ACTIVE_MEMBERSHIP = { id: 1, role: 'staff', status: 'active' };
const PARAMS = { params: { id: '100' } };

// Last sql call = the inbox SELECT. Its query text + bound values let us assert
// the join/scoping shape.
const lastCall = () => sql.mock.calls[sql.mock.calls.length - 1];
const lastQueryText = () => (lastCall()?.[0] ?? []).join(' ');
const lastValues = () => lastCall()?.slice(1) ?? [];

const inboxReq = (query = '') =>
  new Request(`http://localhost/api/providers/100/bookings${query}`);

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('GET /api/providers/[id]/bookings', () => {
  it('401 when unauthenticated', async () => {
    auth.mockResolvedValue(null);
    const res = await GET(inboxReq(), PARAMS);
    expect(res.status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it('non-staff → 403', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PROFILE_ROW]) // profile
      .mockResolvedValueOnce([]); // requireProviderRole: no active membership

    const res = await GET(inboxReq(), PARAMS);

    expect(res.status).toBe(403);
  });

  it('returns this provider non-deleted bookings with pet/owner/service context', async () => {
    auth.mockResolvedValue(SESSION);
    const ROWS = [
      {
        id: 9,
        pet_id: 5,
        owner_user_id: 7,
        booking_status: 'requested',
        status: 'scheduled',
        staff_user_id: null,
        pet_name: 'Rex',
        owner_name: 'Jane Doe',
        service_name: 'Annual Checkup',
      },
    ];
    sql
      .mockResolvedValueOnce([PROFILE_ROW]) // profile
      .mockResolvedValueOnce([ACTIVE_MEMBERSHIP]) // membership
      .mockResolvedValueOnce(ROWS); // inbox SELECT

    const res = await GET(inboxReq(), PARAMS);

    expect(res.status).toBe(200);
    // Ticket B4: each row carries pay_with_credit (false here — the flag query returns none).
    expect(await res.json()).toEqual({
      bookings: ROWS.map((r) => withBookingPaymentState({ ...r, pay_with_credit: false })),
    });

    // The inbox SELECT is call index 2 (0=profile, 1=membership); the B4 flag query follows it.
    const text = (sql.mock.calls[2]?.[0] ?? []).join(' ');
    const selectValues = sql.mock.calls[2]?.slice(1) ?? [];
    expect(text).toContain('FROM vet_appointments');
    // Booking-context joins present.
    expect(text).toContain('pets');
    expect(text).toContain('user_profiles');
    expect(text).toContain('provider_services');
    expect(text).toContain('pet_name');
    expect(text).toContain('owner_name');
    expect(text).toContain('service_name');
    // Scoped to THIS provider + non-deleted, newest first.
    expect(text).toContain('va.provider_id =');
    expect(text).toContain('deleted_at IS NULL');
    expect(text).toContain('ORDER BY va.appointment_date DESC');
    expect(selectValues).toContain('100'); // provider id from path
  });

  it('the SELECT touches NO medical tables', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PROFILE_ROW])
      .mockResolvedValueOnce([ACTIVE_MEMBERSHIP])
      .mockResolvedValueOnce([]);

    await GET(inboxReq(), PARAMS);

    const text = lastQueryText();
    // health_* LOG tables (weight/food/poo/etc.) are medical — never touched here.
    // telehealth_sessions is deliberately excluded from this check: it's the operational
    // video-room record (room_ref/status/started_at), not clinical data — the consult note
    // itself lives in vet_notes via the separate medical_write path, untouched by this route.
    expect(text).not.toMatch(/(?<!tele)health_/);
    expect(text).not.toContain('weight');
    expect(text).not.toContain('vaccinations');
    expect(text).not.toContain('vet_notes');
    expect(text).not.toContain('care_access');
  });

  it('the telehealth LATERAL join surfaces the id/status only (no room_ref/summary)', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PROFILE_ROW])
      .mockResolvedValueOnce([ACTIVE_MEMBERSHIP])
      .mockResolvedValueOnce([]);

    await GET(inboxReq(), PARAMS);

    const text = lastQueryText();
    expect(text).toContain('telehealth_sessions');
    expect(text).toContain('telehealth_session_id');
    expect(text).toContain('telehealth_session_status');
    expect(text).not.toContain('room_ref');
    expect(text).not.toContain('summary');
  });

  it('?booking_status= filters by booking_status', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PROFILE_ROW])
      .mockResolvedValueOnce([ACTIVE_MEMBERSHIP])
      .mockResolvedValueOnce([]);

    await GET(inboxReq('?booking_status=requested'), PARAMS);

    const text = lastQueryText();
    expect(text).toContain('va.booking_status =');
    expect(lastValues()).toContain('requested'); // bound filter value
  });
});

describe('GET /api/providers/[id]/bookings?view=calendar (ticket 2.24)', () => {
  const from = '2026-06-15T00:00:00.000Z';
  const to = '2026-06-22T00:00:00.000Z';
  const calReq = () =>
    new Request(
      `http://localhost/api/providers/100/bookings?view=calendar&from=${from}&to=${to}`,
    );

  it('400 when from/to are missing', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([ACTIVE_MEMBERSHIP]);

    const res = await GET(inboxReq('?view=calendar'), PARAMS);

    expect(res.status).toBe(400);
    // No calendar SELECT ran (only profile + membership).
    expect(sql).toHaveBeenCalledTimes(2);
  });

  it('returns the grid fields incl. location + value/paid, scoped to the window', async () => {
    auth.mockResolvedValue(SESSION);
    const ROWS = [
      {
        id: 9,
        start_at: '2026-06-16T14:00:00.000Z',
        end_at: '2026-06-16T14:30:00.000Z',
        pet_name: 'Rex',
        pet_species: 'Dog',
        owner_name: 'Jane Doe',
        service_name: 'Checkup',
        location_name: 'Main',
        location_address: '1 St',
        value_cents: 5000,
        value_currency: 'ARS',
        paid: true,
      },
    ];
    sql
      .mockResolvedValueOnce([PROFILE_ROW])
      .mockResolvedValueOnce([ACTIVE_MEMBERSHIP])
      .mockResolvedValueOnce(ROWS);

    const res = await GET(calReq(), PARAMS);

    expect(res.status).toBe(200);
    // Ticket B4: pay_with_credit rides each grid row too.
    expect(await res.json()).toEqual({
      bookings: ROWS.map((r) => withBookingPaymentState({ ...r, pay_with_credit: false })),
    });

    // The calendar SELECT is call index 2; the B4 flag query follows it.
    const text = (sql.mock.calls[2]?.[0] ?? []).join(' ');
    // Grid extras present: location join + order value/paid + pet basic info.
    expect(text).toContain('provider_locations');
    expect(text).toContain('location_name');
    expect(text).toContain('value_cents');
    expect(text).toContain('paid');
    expect(text).toContain('pet_species');
    // Window-scoped to start_at [from, to) and to THIS provider.
    expect(text).toContain('va.start_at >=');
    expect(text).toContain('va.start_at <');
    expect(text).toContain('va.provider_id =');
    const values = sql.mock.calls[2]?.slice(1) ?? [];
    expect(values).toContain('100');
    expect(values).toContain(from);
    expect(values).toContain(to);
  });

  it('the calendar SELECT touches NO medical tables', async () => {
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PROFILE_ROW])
      .mockResolvedValueOnce([ACTIVE_MEMBERSHIP])
      .mockResolvedValueOnce([]);

    await GET(calReq(), PARAMS);

    const text = lastQueryText();
    expect(text).not.toContain('health_');
    expect(text).not.toContain('weight');
    expect(text).not.toContain('vaccinations');
    expect(text).not.toContain('vet_notes');
    expect(text).not.toContain('care_access');
  });
});

describe('GET /api/providers/[id]/bookings payment state', () => {
  it('an unpaid booking past its hold reads expired; a paid one reads paid; one without an online payment reads in_person', async () => {
    const old = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const ROWS = [
      { id: 1, order_id: 80, order_status: 'pending', created_at: old },
      { id: 2, order_id: 81, order_status: 'paid', created_at: old },
      { id: 3, order_id: null, order_status: null, created_at: old },
    ];
    auth.mockResolvedValue(SESSION);
    sql
      .mockResolvedValueOnce([PROFILE_ROW])
      .mockResolvedValueOnce([ACTIVE_MEMBERSHIP])
      .mockResolvedValueOnce(ROWS);
    const body = await (await GET(inboxReq(), PARAMS)).json();
    expect(body.bookings.map((b) => b.payment_state)).toEqual(['expired', 'paid', 'in_person']);
    expect(body.bookings.every((b) => !('pay_url' in b))).toBe(true);
  });
});
