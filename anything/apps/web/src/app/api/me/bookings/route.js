import sql from "@/app/api/utils/sql";
import { withBookingPayment } from "@/app/api/utils/payments/bookingPayment";
import { releaseExpiredBookingHolds } from "@/app/api/utils/payments/bookingHolds";
import { auth } from "@/auth";
import { resolveOrCreateUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";

const asList = (rows) => (Array.isArray(rows) ? rows : []);

// GET /api/me/bookings — the OWNER's bookings ACROSS ALL SERVICES, for the owner hub. Phase 2
// ticket 2.14 (docs/phase2-tickets/2.14-dashboards-analytics.md). The owner-side counterpart to
// the per-provider booking inbox: one unified list of every appointment the signed-in owner made
// with ANY provider (vet, groomer, walker, daycare, sitter, trainer — all live on
// vet_appointments via 2.4's generalized booking).
//
// OWNER-context: authorization is the caller's own identity (WHERE owner_user_id = me), exactly
// like every other owner-data route (/api/shop/orders, /api/care-access/grants). It does NOT use
// requireProviderRole. Another owner's bookings never match the WHERE clause; vet_appointments
// RLS is the last line. Soft-deleted rows are excluded.
//
// Split into upcoming (today onward, soonest first) + past (before today, most recent first) so
// the hub can render the two sections without client-side date math. Each row carries the
// provider + pet + service names so the hub links into the existing per-feature screens without
// extra lookups. No new cross-boundary read.
//
// DB is porsager's tagged-template `sql` (SCHEMA_NOTES "neon→porsager"): every query is a tagged
// template; params bind via `${}`. Never sql(string, array).
//
// Upcoming/past boundary: the DB session runs in UTC (confirmed via `SHOW timezone`), so a bare
// `now()::date` compares against the UTC calendar date, not the caller's. For a negative-offset
// timezone (e.g. Buenos Aires, UTC-3) that's wrong for ~3 hours every day (UTC 00:00-03:00, i.e.
// 21:00-24:00 local the previous day): a booking dated the caller's actual "today" has already
// rolled to DB-"tomorrow minus a day" territory and gets bucketed into `past`. Accept the caller's
// own local calendar date as `?today=YYYY-MM-DD` (mobile sends it via canonicalDateTime's
// toCanonicalDate) and use it as the boundary; fall back to `now()::date` when absent/invalid so
// any other caller keeps the previous (UTC) behavior unchanged.
// Validates "YYYY-MM-DD" and rejects impossible calendar dates (e.g. "2026-13-40",
// "2026-02-30") that a bare shape regex would let through and the DB would then reject as an
// invalid date literal. Returns the original string (never a Date — this only ever feeds a
// parameterized ::date cast) or null.
function parseCanonicalDateParam(value) {
  const m = typeof value === "string" && value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const [, year, month, day] = m.map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  const roundTrips =
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day;
  return roundTrips ? value : null;
}

async function GET(request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const userId = await resolveOrCreateUserId(session);
    if (userId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }

    // An unpaid booking whose 30-minute payment hold is over is cancelled (and its owner told) in the background.
    // This is un-scoped (every provider's expired holds, not just this owner's), and used to block this GET on a
    // real DB write plus per-owner notify/email I/O for every hold that happened to be expired anywhere in the app
    // — seen in production as multi-second p95 on this route. releaseExpiredBookingHolds() never throws, and the
    // same release already runs (scoped to one provider) whenever that provider opens their booking inbox, plus
    // daily via cron as a backstop, so a reader here can afford to not wait for this one: a hold released a moment
    // after this read just shows up as "Not paid" next time, same as it does before the backstop cron runs today.
    releaseExpiredBookingHolds().catch((error) => {
      console.error('[me/bookings] background hold release failed (non-fatal):', error?.message);
    });

    const { searchParams } = new URL(request.url);
    const clientToday = parseCanonicalDateParam(searchParams.get("today"));

    // upcoming + past are independent reads: issue them together (pipelined on the request's
    // connection) instead of one after the other. Was 4 sequential round trips, now 1.
    const [upcomingRows, pastRows] = await Promise.all([
      sql`
      SELECT
        va.id,
        va.pet_id,
        va.provider_id,
        va.title,
        va.appointment_date,
        va.appointment_time,
        va.booking_status,
        va.status,
        va.capability,
        va.service_id,
        va.pay_with_credit,
        va.order_id,
        va.created_at,
        o.status AS order_status,
        (
          SELECT pm.external_id FROM payments pm
          WHERE pm.order_id = va.order_id AND pm.rail = 'mercadopago'
          ORDER BY pm.created_at DESC
          LIMIT 1
        ) AS payment_preference_id,
        p.name AS pet_name,
        pr.name AS provider_name,
        pr.slug AS provider_slug,
        s.name AS service_name,
        (
          SELECT ts.status FROM telehealth_sessions ts
          WHERE ts.booking_id = va.id
          ORDER BY ts.created_at DESC
          LIMIT 1
        ) AS telehealth_session_status
      FROM vet_appointments va
      LEFT JOIN pets p ON p.id = va.pet_id
      LEFT JOIN providers pr ON pr.id = va.provider_id
      LEFT JOIN provider_services s ON s.id = va.service_id
      LEFT JOIN orders o ON o.id = va.order_id
      WHERE va.owner_user_id = ${userId}
        AND va.deleted_at IS NULL
        AND va.appointment_date >= COALESCE(${clientToday}::date, now()::date)
      ORDER BY va.appointment_date ASC, va.appointment_time ASC
    `,
      sql`
      SELECT
        va.id,
        va.pet_id,
        va.provider_id,
        va.title,
        va.appointment_date,
        va.appointment_time,
        va.booking_status,
        va.status,
        va.capability,
        va.service_id,
        va.pay_with_credit,
        va.order_id,
        va.created_at,
        o.status AS order_status,
        (
          SELECT pm.external_id FROM payments pm
          WHERE pm.order_id = va.order_id AND pm.rail = 'mercadopago'
          ORDER BY pm.created_at DESC
          LIMIT 1
        ) AS payment_preference_id,
        p.name AS pet_name,
        pr.name AS provider_name,
        pr.slug AS provider_slug,
        s.name AS service_name,
        (
          SELECT ts.status FROM telehealth_sessions ts
          WHERE ts.booking_id = va.id
          ORDER BY ts.created_at DESC
          LIMIT 1
        ) AS telehealth_session_status
      FROM vet_appointments va
      LEFT JOIN pets p ON p.id = va.pet_id
      LEFT JOIN providers pr ON pr.id = va.provider_id
      LEFT JOIN provider_services s ON s.id = va.service_id
      LEFT JOIN orders o ON o.id = va.order_id
      WHERE va.owner_user_id = ${userId}
        AND va.deleted_at IS NULL
        AND va.appointment_date < COALESCE(${clientToday}::date, now()::date)
      ORDER BY va.appointment_date DESC, va.appointment_time DESC
      LIMIT 50
    `,
    ]);

    // pay_with_credit (ticket B4, migration 0091, live in production) is read in the same SELECTs.
    // It used to come from a separate guarded lookup after both lists answered: one more
    // cross-region round trip on every owner-hub poll (health sweep 2026-12-11).
    const upcoming = asList(upcomingRows);
    const past = asList(pastRows);
    // payment_state / hold_expires_at / pay_url (utils/payments/bookingPayment): the owner sees whether a paid booking
    // is paid, still waiting (slot held, "Complete payment"), or expired (slot released, nothing charged).
    const now = Date.now();
    const withFlag = (b) =>
      withBookingPayment({ ...b, pay_with_credit: b.pay_with_credit === true }, now);

    return Response.json({
      upcoming: upcoming.map(withFlag),
      past: past.map(withFlag),
    });
  } catch (error) {
    console.error("[GET /api/me/bookings] Error:", error?.message);
    return Response.json(
      { error: "Failed to fetch bookings" },
      { status: 500 },
    );
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
