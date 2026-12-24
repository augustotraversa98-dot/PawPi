import { describe, it, expect, vi, beforeEach } from 'vitest';

// GET /api/me/bookings — the OWNER's bookings across ALL services (ticket 2.14, owner hub). An
// owner-scoped read (WHERE owner_user_id = me); never requireProviderRole. auth() + `sql` +
// resolveOrCreateUserId mocked at the module boundary (like /api/shop/orders). Asserts anon→401,
// owner-scoping, and the split upcoming/past shape.

import { GET } from './route';
import { auth } from '@/auth';
import sql from '@/app/api/utils/sql';
import { resolveOrCreateUserId } from '@/app/api/utils/currentUser';
import { releaseExpiredBookingHolds } from '@/app/api/utils/payments/bookingHolds';

vi.mock('@/app/api/utils/payments/bookingHolds', () => ({
  releaseExpiredBookingHolds: vi.fn(async () => ({ released: 0 })),
}));
vi.mock('@/auth', () => ({ auth: vi.fn() }));
vi.mock('@/app/api/utils/sql', () => ({ default: vi.fn() }));
vi.mock('@/app/api/utils/currentUser', () => ({ resolveOrCreateUserId: vi.fn() }));

const SESSION = { user: { id: 42 }, expires: '9999999999' };
const req = (qs = '') => new Request(`http://localhost/api/me/bookings${qs}`);
const allQueryTexts = () => sql.mock.calls.map((c) => (c[0] ?? []).join(' '));
const allBoundValues = () => sql.mock.calls.flatMap((c) => c.slice(1));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  resolveOrCreateUserId.mockResolvedValue(7);
});

describe('GET /api/me/bookings', () => {
  it('401 when unauthenticated', async () => {
    auth.mockResolvedValue(null);
    const res = await GET(req());
    expect(res.status).toBe(401);
    expect(sql).not.toHaveBeenCalled();
  });

  it('404 when the caller has no profile', async () => {
    auth.mockResolvedValue(SESSION);
    resolveOrCreateUserId.mockResolvedValueOnce(null);
    const res = await GET(req());
    expect(res.status).toBe(404);
  });

  it('does not wait on releasing expired holds (background, non-blocking; was multi-second p95 on this route)', async () => {
    auth.mockResolvedValue(SESSION);
    let resolveRelease;
    releaseExpiredBookingHolds.mockReturnValueOnce(new Promise((r) => { resolveRelease = r; }));
    sql.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(releaseExpiredBookingHolds).toHaveBeenCalledTimes(1);
    resolveRelease({ released: 0 }); // avoid an unhandled-rejection warning leaking into other tests
  });

  it('a failed background release never fails the request (releaseExpiredBookingHolds never throws, but belt + suspenders)', async () => {
    auth.mockResolvedValue(SESSION);
    releaseExpiredBookingHolds.mockRejectedValueOnce(new Error('db down'));
    sql.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

    const res = await GET(req());
    expect(res.status).toBe(200);
  });

  it('returns split upcoming/past, both scoped to owner_user_id', async () => {
    auth.mockResolvedValue(SESSION);
    const UPCOMING = [{ id: 1, provider_name: 'Vet A', pet_name: 'Rex' }];
    const PAST = [{ id: 2, provider_name: 'Groomer B', pet_name: 'Rex' }];
    sql.mockResolvedValueOnce(UPCOMING).mockResolvedValueOnce(PAST);

    const res = await GET(req());
    expect(res.status).toBe(200);
    // Ticket B4: each booking carries pay_with_credit (false when the row has none).
    expect(await res.json()).toEqual({
      upcoming: UPCOMING.map((b) => ({ ...b, pay_with_credit: false, payment_state: "in_person", hold_expires_at: null, pay_url: null })),
      past: PAST.map((b) => ({ ...b, pay_with_credit: false, payment_state: "in_person", hold_expires_at: null, pay_url: null })),
    });

    // The two main SELECTs are calls 0 (upcoming) + 1 (past), and the only queries.
    expect(sql).toHaveBeenCalledTimes(2);
    for (const call of sql.mock.calls.slice(0, 2)) {
      const text = (call?.[0] ?? []).join(' ');
      expect(text).toContain('FROM vet_appointments');
      expect(text).toContain('va.owner_user_id =');
      expect(text).toContain('deleted_at IS NULL');
      // provider_slug is needed to route a tapped booking row to its per-service screen
      // (the mobile My Hub, ticket 2.14 follow-up).
      expect(text).toContain('pr.slug AS provider_slug');
      expect(text).toContain('va.pay_with_credit');
    }
    // owner id (7) is bound, NOT a provider id.
    const boundValues = sql.mock.calls.flatMap((c) => c.slice(1));
    expect(boundValues).toContain(7);
  });

  it('empty → { upcoming: [], past: [] }', async () => {
    auth.mockResolvedValue(SESSION);
    sql.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const res = await GET(req());
    expect(await res.json()).toEqual({ upcoming: [], past: [] });
  });

  // The DB session runs in UTC (confirmed live via `SHOW timezone`), so a bare `now()::date`
  // boundary is wrong for a negative-offset caller (e.g. Buenos Aires, UTC-3) for ~3 hours a
  // day. The client may pass its own local calendar date as `?today=`.
  describe('the today= boundary override', () => {
    it('uses the caller-supplied local date as the boundary, not now()::date', async () => {
      auth.mockResolvedValue(SESSION);
      sql.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

      await GET(req('?today=2026-07-31'));

      for (const text of allQueryTexts()) {
        expect(text).toContain('COALESCE(');
        expect(text).toContain('::date, now()::date)');
      }
      expect(allBoundValues()).toContain('2026-07-31');
    });

    it('falls back to now()::date when today= is absent (unchanged prior behavior)', async () => {
      auth.mockResolvedValue(SESSION);
      sql.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

      await GET(req());

      expect(allBoundValues()).toContain(null);
    });

    it.each(['not-a-date', '2026-13-40', '2026/07/31', ''])(
      'falls back to now()::date for an invalid today=%s (never lets an unvalidated value reach the query)',
      async (bad) => {
        auth.mockResolvedValue(SESSION);
        sql.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

        await GET(req(`?today=${encodeURIComponent(bad)}`));

        expect(allBoundValues()).toContain(null);
        expect(allBoundValues()).not.toContain(bad);
      },
    );
  });

  // Speed (health sweep 2026-12-08, 2026-12-11): the database is in another region, so each
  // sequential round trip adds real latency to the owner hub, which polls this route. The two lists
  // are fetched together and pay_with_credit comes back in the same rows: one round trip in total.
  it('issues upcoming + past together and reads pay_with_credit in the same queries (no third lookup)', async () => {
    auth.mockResolvedValue(SESSION);
    let release;
    const gate = new Promise((r) => { release = r; });
    sql
      .mockImplementationOnce(() => gate.then(() => [{ id: 1, pay_with_credit: null }]))
      .mockImplementationOnce(() => gate.then(() => [{ id: 2, pay_with_credit: true }]));

    const pending = GET(req());
    await new Promise((r) => setTimeout(r, 0));
    // Both main SELECTs are in flight before either has answered.
    expect(sql).toHaveBeenCalledTimes(2);
    release();

    const res = await pending;
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      upcoming: [{ id: 1, pay_with_credit: false, payment_state: "in_person", hold_expires_at: null, pay_url: null }],
      past: [{ id: 2, pay_with_credit: true, payment_state: null, hold_expires_at: null, pay_url: null }],
    });
    expect(sql).toHaveBeenCalledTimes(2);
    for (const text of allQueryTexts()) expect(text).not.toContain('WHERE id = ANY(');
  });
});

describe("GET /api/me/bookings payment state", () => {
  beforeEach(() => auth.mockResolvedValue(SESSION));
  it("a paid booking still inside its hold reads 'awaiting' with a pay link; the helper columns never leak", async () => {
    const created = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    sql
      .mockResolvedValueOnce([
        { id: 9, order_id: 81, order_status: "pending", created_at: created, payment_preference_id: "pref-1" },
      ])
      .mockResolvedValueOnce([]);
    const body = await (await GET(new Request("http://localhost/api/me/bookings"))).json();
    const b = body.upcoming[0];
    expect(b.payment_state).toBe("awaiting");
    expect(b.pay_url).toBe("https://www.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref-1");
    expect(typeof b.hold_expires_at).toBe("string");
    expect(b).not.toHaveProperty("payment_preference_id");
  });

  it("past the hold an unpaid booking reads 'expired' with no pay link", async () => {
    const created = new Date(Date.now() - 31 * 60 * 1000).toISOString();
    sql
      .mockResolvedValueOnce([
        { id: 9, order_id: 81, order_status: "pending", created_at: created, payment_preference_id: "pref-1" },
      ])
      .mockResolvedValueOnce([]);
    const b = (await (await GET(new Request("http://localhost/api/me/bookings"))).json()).upcoming[0];
    expect(b.payment_state).toBe("expired");
    expect(b.pay_url).toBeNull();
  });
});
