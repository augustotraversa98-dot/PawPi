import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext, withSavepoint } from "@/app/api/utils/requestContext";
import { withBookingPayment } from "@/app/api/utils/payments/bookingPayment";
import { serviceRules, clientChangeOptions } from "@/app/api/utils/serviceClientRules";
import { loadProviderBusy } from "@/app/api/utils/providerBusy";
import { notifyProviderTeam } from "@/app/api/utils/providerNotify";
import { bizNotifyBody } from "@/app/api/utils/notify";
import { getCalendarSync } from "@/app/api/utils/calendarSync";
import { wallClockIn } from "@/app/api/utils/calendarEntries";
import {
  generateSlotsForDate,
  isSlotBookable,
  composeIso,
  timeToMinutes,
  DEFAULT_TIME_ZONE,
} from "@/app/api/utils/availability";

// POST /api/me/bookings/[id]/reschedule — the OWNER moves their own business booking to another open time
// (Tats 2026-12-12). Allowed only when the booking's service lets clients reschedule (0201
// provider_services.client_can_reschedule) and the booking is upcoming (requested/confirmed, not an unpaid hold).
//
// Body: { start_at } (a slot start from GET /availability), or { appointment_date, appointment_time } for a
// business with no working-hours windows. The SAME row moves, so the old time is free the moment this commits and
// the new one is booked: the business inbox and calendar, the owner's activity, reminders (they read the row's
// date/time) and slot availability all follow. The business team gets a biz_booking_change bell.
const json = (body, status = 200) => Response.json(body, { status });

function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

async function POST(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) return json({ error: "Unauthorized" }, 401);
    const userId = await resolveUserId(session.user.id);
    if (userId === null) return json({ error: "User profile not found" }, 404);

    const body = (await request.json().catch(() => null)) ?? {};
    const rows = await sql`
      SELECT
        va.id, va.provider_id, va.booking_status, va.status, va.capability, va.service_id, va.staff_user_id,
        va.start_at, va.end_at, va.appointment_date, va.appointment_time, va.order_id, va.created_at,
        o.status AS order_status,
        NULL AS payment_preference_id,
        pr.time_zone AS provider_time_zone,
        s.name AS service_name,
        s.duration_min,
        to_jsonb(s)->>'client_can_cancel' AS client_can_cancel,
        to_jsonb(s)->>'client_can_reschedule' AS client_can_reschedule
      FROM vet_appointments va
      LEFT JOIN orders o ON o.id = va.order_id
      LEFT JOIN providers pr ON pr.id = va.provider_id
      LEFT JOIN provider_services s ON s.id = va.service_id
      WHERE va.id = ${params.id}
        AND va.owner_user_id = ${userId}
        AND va.deleted_at IS NULL
      LIMIT 1
    `;
    if (rows.length === 0) return json({ error: "Booking not found" }, 404);
    const booking = withBookingPayment(rows[0]);
    const options = clientChangeOptions(booking, serviceRules(rows[0]));
    if (!options.can_reschedule) {
      return json(
        {
          error: "This business doesn't allow moving this booking from the app. Message them to change it.",
          code: "reschedule_not_allowed",
        },
        409,
      );
    }

    const timeZone = booking.provider_time_zone || DEFAULT_TIME_ZONE;
    const stepMinutes = Number(booking.duration_min) > 0 ? Number(booking.duration_min) : 30;

    // The requested new start, as an absolute instant.
    let start = null;
    if (body.start_at) {
      const d = new Date(body.start_at);
      if (!Number.isNaN(d.getTime())) start = d;
    } else if (
      /^\d{4}-\d{2}-\d{2}$/.test(String(body.appointment_date)) &&
      /^\d{1,2}:\d{2}/.test(String(body.appointment_time))
    ) {
      try {
        start = new Date(composeIso(body.appointment_date, timeToMinutes(body.appointment_time), timeZone));
      } catch {
        start = null;
      }
    }
    if (!start || Number.isNaN(start.getTime())) {
      return json({ error: "Pick the new day and time.", code: "time_invalid" }, 400);
    }
    if (start.getTime() <= Date.now()) return json({ error: "slot_in_past" }, 422);

    const startIso = start.toISOString();
    const wallDate = wallClockIn(start, timeZone).date;
    const providerId = booking.provider_id;
    const staffId = booking.staff_user_id ?? null;
    const ownStart = booking.start_at ? new Date(booking.start_at).getTime() : null;
    const ownEnd = booking.end_at ? new Date(booking.end_at).getTime() : null;
    // This booking's own current time is not "taken" against itself (moving 30 minutes later inside an hour).
    const notSelf = (b) =>
      !(
        ownStart != null &&
        new Date(b.start).getTime() === ownStart &&
        new Date(b.end).getTime() === ownEnd &&
        (b.source == null || b.source === "booking")
      );

    const windows =
      staffId != null
        ? await sql`
            SELECT weekday, start_time, end_time, slot_minutes
            FROM provider_availability
            WHERE provider_id = ${providerId} AND active = true
              AND (staff_user_id = ${staffId} OR staff_user_id IS NULL)
              AND (capability = ${booking.capability} OR capability IS NULL)
          `
        : await sql`
            SELECT weekday, start_time, end_time, slot_minutes
            FROM provider_availability
            WHERE provider_id = ${providerId} AND active = true
              AND (capability = ${booking.capability} OR capability IS NULL)
          `;

    let endIso;
    if (windows.length > 0) {
      // Same rule as booking: the new time must be an exact open slot start of this service's length.
      const taken = (
        await loadProviderBusy([providerId], addDays(wallDate, -1), addDays(wallDate, 2), { staffUserId: staffId })
      )
        .filter(notSelf)
        .map(({ start: s, end: e }) => ({ start: s, end: e }));
      const slot = generateSlotsForDate(wallDate, windows, timeZone, { stepMinutes }).find(
        (o) => o.start === startIso,
      );
      if (!slot) return json({ error: "selected_slot_unavailable" }, 422);
      if (!isSlotBookable(slot, windows, taken, timeZone, { stepMinutes })) {
        return json({ error: "selected_slot_unavailable" }, 409);
      }
      endIso = slot.end;
    } else {
      // No working hours set: any future time that clashes with nothing on the business's calendar.
      endIso = new Date(start.getTime() + stepMinutes * 60000).toISOString();
      const clash = (await loadProviderBusy([providerId], startIso, endIso, { staffUserId: staffId })).filter(notSelf);
      if (clash.length > 0) return json({ error: "selected_slot_unavailable" }, 409);
    }

    const wall = wallClockIn(new Date(startIso), timeZone);
    let updated;
    try {
      updated = await withSavepoint(
        () => sql`
          UPDATE vet_appointments
          SET start_at = ${startIso},
              end_at = ${endIso},
              appointment_date = ${wall.date},
              appointment_time = ${wall.time},
              updated_at = NOW()
          WHERE id = ${booking.id} AND owner_user_id = ${userId}
            AND booking_status IN ('requested', 'confirmed') AND deleted_at IS NULL
          RETURNING id, provider_id, start_at, end_at, appointment_date, appointment_time, booking_status, status
        `,
      );
    } catch (e) {
      // idx_vet_appointments_no_double_book (0030): someone took that staff member's time a moment ago.
      if (e?.code === "23505") return json({ error: "selected_slot_unavailable" }, 409);
      throw e;
    }
    if (updated.length === 0) {
      return json({ error: "This booking just changed. Refresh to see its current state.", code: "booking_changed" }, 409);
    }

    await notifyProviderTeam({
      providerId,
      actor: userId,
      type: "biz_booking_change",
      subjectRef: booking.id,
      body: bizNotifyBody({ kind: "reschedule", date: wall.date, time: wall.time, status: updated[0].status ?? null }),
    });
    try {
      await getCalendarSync().updateBooking(updated[0]);
    } catch (e) {
      console.error("[POST me/bookings reschedule] calendar sync (non-fatal):", e?.message);
    }

    return json({ booking: updated[0] });
  } catch (error) {
    console.error("[POST /api/me/bookings/[id]/reschedule]", error);
    return json({ error: "Internal server error" }, 500);
  }
}

const wrappedPOST = withRequestContext(POST);
export { wrappedPOST as POST };
