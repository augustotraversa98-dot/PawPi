import { describe, it, expect, vi, beforeEach } from 'vitest';

// POST /api/me/bookings/[id]/reschedule — the owner moves their own business booking. sql, auth, the busy loader
// and the team notifier are mocked; the slot maths (utils/availability) runs for real.
import { POST } from './route';
import { auth } from '@/auth';
import sql from '@/app/api/utils/sql';
import { loadProviderBusy } from '@/app/api/utils/providerBusy';
import { notifyProviderTeam } from '@/app/api/utils/providerNotify';
import { composeIso } from '@/app/api/utils/availability';

vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/app/api/utils/sql', () => ({ default: vi.fn() }));
vi.mock('@/app/api/utils/currentUser', () => ({ resolveUserId: vi.fn(async () => 7) }));
vi.mock('@/app/api/utils/requestContext', () => ({
  withRequestContext: (fn) => fn,
  withSavepoint: (fn) => fn(),
}));
vi.mock('@/app/api/utils/providerBusy', () => ({ loadProviderBusy: vi.fn(async () => []) }));
vi.mock('@/app/api/utils/providerNotify', () => ({ notifyProviderTeam: vi.fn(async () => {}) }));

const TZ = 'America/Argentina/Buenos_Aires';
const DAY = '2099-03-10';
const at = (hhmm) => composeIso(DAY, Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)), TZ);
const ALL_WEEK = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
  weekday,
  start_time: '09:00',
  end_time: '12:00',
  slot_minutes: 30,
}));

const booking = (over = {}) => ({
  id: 55,
  provider_id: 3,
  booking_status: 'confirmed',
  status: 'scheduled',
  capability: 'vet',
  service_id: 9,
  staff_user_id: null,
  start_at: at('09:00'),
  end_at: at('09:30'),
  appointment_date: DAY,
  appointment_time: '09:00',
  order_id: null,
  created_at: new Date().toISOString(),
  order_status: null,
  payment_preference_id: null,
  provider_time_zone: TZ,
  service_name: 'Chequeo',
  duration_min: 30,
  client_can_cancel: 'true',
  client_can_reschedule: 'true',
  ...over,
});

const post = (body) =>
  POST(
    new Request('http://localhost/api/me/bookings/55/reschedule', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: { id: '55' } },
  );
const updateCall = () => sql.mock.calls.find((c) => (c[0] ?? []).join(' ').includes('UPDATE vet_appointments'));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  auth.mockResolvedValue({ user: { id: 42 } });
});

describe('POST /api/me/bookings/[id]/reschedule', () => {
  it('401 when signed out', async () => {
    auth.mockResolvedValue(null);
    expect((await post({ start_at: at('10:00') })).status).toBe(401);
  });

  it('404 for a booking that is not mine', async () => {
    sql.mockResolvedValueOnce([]);
    expect((await post({ start_at: at('10:00') })).status).toBe(404);
  });

  it('409 when the service does not let clients reschedule', async () => {
    sql.mockResolvedValueOnce([booking({ client_can_reschedule: 'false' })]);
    const res = await post({ start_at: at('10:00') });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('reschedule_not_allowed');
    expect(updateCall()).toBeUndefined();
  });

  it('moves the same row to an open slot and tells the business', async () => {
    sql
      .mockResolvedValueOnce([booking()]) // load
      .mockResolvedValueOnce(ALL_WEEK) // windows
      .mockResolvedValueOnce([{ id: 55, provider_id: 3, start_at: at('10:00'), status: 'scheduled' }]); // update
    // The booking's own current time is in the busy list: it must not block a move.
    loadProviderBusy.mockResolvedValueOnce([{ start: at('09:00'), end: at('09:30'), source: 'booking' }]);
    const res = await post({ start_at: at('10:00') });
    expect(res.status).toBe(200);
    const values = updateCall().slice(1);
    expect(values).toContain(at('10:00'));
    expect(values).toContain(at('10:30'));
    expect(values).toContain('10:00:00');
    expect(values).toContain(DAY);
    expect(notifyProviderTeam).toHaveBeenCalledWith(
      expect.objectContaining({ providerId: 3, type: 'biz_booking_change' }),
    );
  });

  it('409 when the new slot is taken by someone else', async () => {
    sql.mockResolvedValueOnce([booking()]).mockResolvedValueOnce(ALL_WEEK);
    loadProviderBusy.mockResolvedValueOnce([{ start: at('10:00'), end: at('10:30'), source: 'booking' }]);
    const res = await post({ start_at: at('10:00') });
    expect(res.status).toBe(409);
    expect(updateCall()).toBeUndefined();
  });

  it('422 for a time that is not a slot start (outside hours)', async () => {
    sql.mockResolvedValueOnce([booking()]).mockResolvedValueOnce(ALL_WEEK);
    expect((await post({ start_at: at('18:00') })).status).toBe(422);
  });

  it('422 for a time in the past', async () => {
    sql.mockResolvedValueOnce([booking()]);
    expect((await post({ start_at: '2001-01-01T12:00:00.000Z' })).status).toBe(422);
  });

  it('a unique-index race answers 409, not 500', async () => {
    const race = Object.assign(new Error('dup'), { code: '23505' });
    sql.mockResolvedValueOnce([booking()]).mockResolvedValueOnce(ALL_WEEK).mockRejectedValueOnce(race);
    expect((await post({ start_at: at('10:00') })).status).toBe(409);
  });
});
