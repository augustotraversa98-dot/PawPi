import sql from "@/app/api/utils/sql";
import { auth } from "@/auth";
import {
  requireProviderRole,
  ALL_PROVIDER_ROLES,
} from "@/app/api/utils/providerAuth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { refund } from "@/app/api/utils/payments";
import { safeNotify, safeNotifyIsolated, bookingNotifyBody } from "@/app/api/utils/notify";
import { withSavepoint } from "@/app/api/utils/requestContext";
import { validateRange, wallClockIn } from "@/app/api/utils/calendarEntries";

// PATCH /api/providers/[id]/bookings/[appointmentId] — act on ONE booking.
// Ticket 6b (docs/provider-design.md §4 item 6, provider half). The provider's
// front desk confirms / declines / cancels / assigns a vet_appointments row an
// owner booked (6a).
//
// AUTH: booking management is OPERATIONAL — any ACTIVE staff may act (not just
// owner|admin), so this authorizes with ALL_PROVIDER_ROLES.
//
// CROSS-PROVIDER ISOLATION: every read/write is scoped WHERE id = ${appointmentId}
// AND provider_id = ${providerId}. An appointment id belonging to ANOTHER provider
// matches no row → 404 (the cross-provider footgun, same as 4b/4c child routes).
//
// REMINDER DECISION (locked, docs/provider-design.md + 6b ticket): reminders fire
// on a 'requested' booking (no change to reminder code). DECLINE and provider
// CANCEL set reminder_enabled=false AND status='cancelled' so the existing engine
// stops reminding about a dead appointment. CONFIRM does NOT touch reminder_enabled
// or the lifecycle status column.
//
// DB is porsager's tagged-template `sql` (SCHEMA_NOTES "neon→porsager"): every
// query is a tagged template; params bind via `${}`.

const VALID_ACTIONS = ["confirm", "decline", "cancel", "assign", "complete", "reschedule", "refund"];

async function PATCH(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }

    const providerId = params.id;
    const appointmentId = params.appointmentId;
    const userId = await resolveUserId(session.user.id);
    if (userId === null) {
      return Response.json({ error: "User profile not found" }, { status: 404 });
    }

    // OPERATIONAL write — any active staff member may act on a booking.
    await requireProviderRole(providerId, userId, ALL_PROVIDER_ROLES);

    const body = (await request.json()) ?? {};
    const { action, staffUserId } = body;

    if (!VALID_ACTIONS.includes(action)) {
      return Response.json(
        {
          error:
            "action must be one of confirm, decline, cancel, assign, complete, reschedule, refund",
        },
        { status: 400 },
      );
    }

    // Cross-provider isolation: load the target scoped to BOTH ids. Another
    // provider's appointment id (or a soft-deleted one) matches no row → 404.
    // owner_user_id + provider/service names + the appointment date/time are pulled so a
    // lifecycle change can notify the OWNER (below) with the display context the bell needs.
    const rows = await sql`
      SELECT
        va.id,
        va.booking_status,
        va.status,
        va.order_id,
        va.owner_user_id,
        va.appointment_date,
        va.appointment_time,
        va.start_at,
        va.end_at,
        p.name AS provider_name,
        p.time_zone AS provider_time_zone,
        s.name AS service_name
      FROM vet_appointments va
      LEFT JOIN providers p ON p.id = va.provider_id
      LEFT JOIN provider_services s ON s.id = va.service_id
      WHERE va.id = ${appointmentId}
        AND va.provider_id = ${providerId}
        AND va.deleted_at IS NULL
      LIMIT 1
    `;
    if (rows.length === 0) {
      return Response.json({ error: "Booking not found" }, { status: 404 });
    }
    const currentStatus = rows[0].booking_status;

    // The customer cancelled (lifecycle status) but the workflow column may be stale on older rows:
    // a cancelled booking can't be confirmed/completed/assigned (flow audit F3-08). Refunding it is the one
    // thing a business still does on a cancelled booking.
    if (
      action !== "refund" &&
      rows[0].status === "cancelled" &&
      currentStatus !== "declined" &&
      currentStatus !== "cancelled"
    ) {
      return Response.json(
        { error: "The customer cancelled this booking.", code: "booking_cancelled" },
        { status: 409 },
      );
    }
    const staleResponse = () =>
      Response.json(
        { error: "This booking just changed. Refresh to see its current state.", code: "booking_changed" },
        { status: 409 },
      );

    // Notify the booking's OWNER of a lifecycle change, deep-linking to the booking
    // summary (/service/booking-summary?id=<appointment id>). actor = the acting staff
    // member; recipient = the owner (a DIFFERENT user, so app_notify's cross-user insert
    // path applies). Fire-and-never-throw — a notify failure must never fail the action.
    const notifyOwner = (type) =>
      safeNotify({
        recipient: rows[0].owner_user_id,
        actor: userId,
        type,
        subjectRef: String(appointmentId),
        body: bookingNotifyBody({
          service: rows[0].service_name ?? null,
          provider: rows[0].provider_name ?? null,
          date: rows[0].appointment_date,
          time: rows[0].appointment_time,
        }),
      });

    // Cancel any still-open telehealth session linked to this booking (0040 telehealth_sessions,
    // booking_id FK). Keeps the owner's consult card in sync with a declined/cancelled booking so
    // it never lingers as "Scheduled". Only scheduled/in_progress sessions are touched (an already
    // ended session is left as history); a booking with no consult is a no-op.
    // `expectedStates` guards the cascade: if the booking has already moved on (another staff member
    // or the customer acted first) the consult is left alone and the guarded UPDATE below answers 409.
    const cancelLinkedTelehealthSession = async (bookingId, expectedStates) => {
      await sql`
        UPDATE telehealth_sessions
        SET status = ${"cancelled"}, updated_at = NOW()
        WHERE booking_id = ${bookingId}
          AND status IN ('scheduled', 'in_progress')
          AND EXISTS (
            SELECT 1 FROM vet_appointments
            WHERE id = ${bookingId} AND booking_status = ANY(${expectedStates})
          )
      `;
    };

    // Validate the assignee is ACTIVE provider_staff of THIS provider. Returns a
    // {error,status} object on failure, or null when ok (or no assignee given and
    // none required — the caller decides if it's required).
    const assertActiveStaff = async (assignee) => {
      if (assignee === undefined || assignee === null) {
        return { error: "staffUserId is required to assign", status: 400 };
      }
      const staffRows = await sql`
        SELECT id FROM provider_staff
        WHERE provider_id = ${providerId}
          AND user_profile_id = ${assignee}
          AND status = 'active'
        LIMIT 1
      `;
      if (staffRows.length === 0) {
        return {
          error: "Assignee is not active staff of this provider",
          status: 400,
        };
      }
      return null;
    };

    if (action === "confirm") {
      // Only a 'requested' booking can be confirmed.
      if (currentStatus !== "requested") {
        return Response.json(
          { error: "Only a requested booking can be confirmed" },
          { status: 409 },
        );
      }
      // PAYMENT GATE (pay-before-accept): a booking that carries an order_id — a paid,
      // charge-at-request service (0070 payment_policy deposit/full) — may only be
      // confirmed once its payment is SETTLED (orders.status='paid', which only a
      // signature-verified MercadoPago webhook sets). A pending/failed/absent payment
      // must NOT be acceptable. Pay-in-person / free bookings carry NO order_id and are
      // unaffected. This never marks anything paid; it only refuses to confirm the unpaid.
      const orderId = rows[0].order_id;
      if (orderId != null) {
        const orderRows = await sql`
          SELECT status FROM orders WHERE id = ${orderId} LIMIT 1
        `;
        const orderStatus = orderRows[0]?.status ?? null;
        if (orderStatus !== "paid") {
          return Response.json(
            {
              error:
                "This booking hasn't been paid yet — it can't be confirmed until the customer's payment is completed.",
              reason: "unpaid",
              payment_status: orderStatus,
            },
            { status: 409 },
          );
        }
      }
      // Optionally assign-while-confirming. Do NOT touch reminder_enabled/status.
      if (staffUserId !== undefined && staffUserId !== null) {
        const err = await assertActiveStaff(staffUserId);
        if (err) {
          return Response.json({ error: err.error }, { status: err.status });
        }
        const updated = await sql`
          UPDATE vet_appointments
          SET booking_status = ${"confirmed"},
              staff_user_id = ${staffUserId},
              updated_at = NOW()
          WHERE id = ${appointmentId} AND provider_id = ${providerId}
          AND booking_status = 'requested' AND deleted_at IS NULL
          RETURNING *
        `;
        if (updated.length === 0) return staleResponse();
        await notifyOwner("booking_confirmed");
        return Response.json({ booking: updated[0] });
      }
      const updated = await sql`
        UPDATE vet_appointments
        SET booking_status = ${"confirmed"}, updated_at = NOW()
        WHERE id = ${appointmentId} AND provider_id = ${providerId}
        AND booking_status = 'requested' AND deleted_at IS NULL
        RETURNING *
      `;
      if (updated.length === 0) return staleResponse();
      await notifyOwner("booking_confirmed");
      return Response.json({ booking: updated[0] });
    }

    if (action === "decline") {
      // Only a 'requested' booking can be declined. Stop the reminder engine:
      // status='cancelled' + reminder_enabled=false alongside booking_status.
      if (currentStatus !== "requested") {
        return Response.json(
          { error: "Only a requested booking can be declined" },
          { status: 409 },
        );
      }
      // Cascade to the linked telehealth consult so it doesn't keep reading "Scheduled"/"Consult
      // ended" after the booking is dead. Only a still-open session (scheduled/in_progress) is
      // cancelled; a no-op when the booking has no consult. Same request tx as the update below.
      await cancelLinkedTelehealthSession(appointmentId, ["requested"]);
      const updated = await sql`
        UPDATE vet_appointments
        SET booking_status = ${"declined"},
            status = ${"cancelled"},
            reminder_enabled = ${false},
            updated_at = NOW()
        WHERE id = ${appointmentId} AND provider_id = ${providerId}
          AND booking_status = 'requested' AND deleted_at IS NULL
        RETURNING *
      `;
      if (updated.length === 0) return staleResponse();

      // Pay-at-request model: if the customer already paid for this booking, declining it
      // must refund them. Best-effort — the decline NEVER fails on a refund error (an
      // admin can retry via POST /api/payments/[id]/refund). Only an APPROVED payment on
      // the linked order is refundable; unpaid / pay-in-person bookings skip this entirely.
      let refundResult = null;
      const orderId = rows[0].order_id;
      if (orderId != null) {
        try {
          const payRows = await sql`
            SELECT * FROM payments
            WHERE order_id = ${orderId} AND status = ${"approved"}
            ORDER BY id DESC
            LIMIT 1
          `;
          if (payRows.length > 0) {
            await refund(payRows[0]);
            refundResult = { refunded: true, payment_id: payRows[0].id };
          }
        } catch (refundError) {
          console.error(
            "[PATCH bookings decline] refund failed (booking still declined):",
            refundError.message,
          );
          refundResult = { refunded: false, refund_error: refundError.message };
        }
      }

      await notifyOwner("booking_declined");
      return Response.json({ booking: updated[0], refund: refundResult });
    }

    if (action === "cancel") {
      // Provider cancels a live booking (requested OR confirmed). Same
      // reminder-killing writes as decline.
      if (currentStatus !== "requested" && currentStatus !== "confirmed") {
        return Response.json(
          { error: "Only a requested or confirmed booking can be cancelled" },
          { status: 409 },
        );
      }
      // Same cascade as decline — a cancelled booking cancels its linked (still-open) consult.
      await cancelLinkedTelehealthSession(appointmentId, ["requested", "confirmed"]);
      const updated = await sql`
        UPDATE vet_appointments
        SET booking_status = ${"cancelled"},
            status = ${"cancelled"},
            reminder_enabled = ${false},
            updated_at = NOW()
        WHERE id = ${appointmentId} AND provider_id = ${providerId}
          AND booking_status IN ('requested', 'confirmed') AND deleted_at IS NULL
        RETURNING *
      `;
      if (updated.length === 0) return staleResponse();
      await notifyOwner("booking_cancelled");
      return Response.json({ booking: updated[0] });
    }

    if (action === "refund") {
      // The business refunds a CANCELLED booking that was paid online (Tats 2026-12-12: when a client cancels a paid
      // booking, the business decides and sends the refund). Only the approved payment on the booking's own order is
      // refunded, in full, through the rail (MercadoPago refunds on the business's own connected account).
      const cancelled =
        rows[0].status === "cancelled" || currentStatus === "cancelled" || currentStatus === "declined";
      if (!cancelled) {
        return Response.json(
          { error: "Cancel the booking first, then refund it.", code: "refund_not_cancelled" },
          { status: 409 },
        );
      }
      const orderId = rows[0].order_id;
      const payRows =
        orderId == null
          ? []
          : await sql`
              SELECT * FROM payments
              WHERE order_id = ${orderId} AND status = ${"approved"}
              ORDER BY id DESC
              LIMIT 1
            `;
      if (payRows.length === 0) {
        return Response.json(
          { error: "There is no online payment to refund on this booking.", code: "nothing_to_refund" },
          { status: 409 },
        );
      }
      try {
        await refund(payRows[0]);
      } catch (refundError) {
        console.error("[PATCH bookings refund] refund failed:", refundError.message);
        return Response.json(
          {
            error: "Mercado Pago didn't accept the refund. Try again in a few minutes.",
            code: "refund_failed",
          },
          { status: 502 },
        );
      }
      // Isolated: before 0201 the 'booking_refunded' type is not in the CHECK list yet; that must not undo the refund.
      await safeNotifyIsolated({
        recipient: rows[0].owner_user_id,
        actor: userId,
        type: "booking_refunded",
        subjectRef: String(appointmentId),
        body: bookingNotifyBody({
          service: rows[0].service_name ?? null,
          provider: rows[0].provider_name ?? null,
          date: rows[0].appointment_date,
          time: rows[0].appointment_time,
        }),
      });
      return Response.json({ refund: { refunded: true, payment_id: payRows[0].id } });
    }

    if (action === "complete") {
      // Provider marks a CONFIRMED booking as done (2.4). This sets the LIFECYCLE
      // status='completed' — the EXACT column + value the reviews gate (2.2) reads, so
      // completing a booking is what unlocks the owner's "leave a review". booking_status
      // is mirrored to 'completed' for the booking workflow. reminder_enabled is set
      // false so the engine stops reminding about a finished appointment (a completed
      // appointment is in the past; this matches decline/cancel's reminder-killing).
      if (currentStatus !== "confirmed") {
        return Response.json(
          { error: "Only a confirmed booking can be completed" },
          { status: 409 },
        );
      }
      const updated = await sql`
        UPDATE vet_appointments
        SET booking_status = ${"completed"},
            status = ${"completed"},
            reminder_enabled = ${false},
            updated_at = NOW()
        WHERE id = ${appointmentId} AND provider_id = ${providerId}
          AND booking_status = 'confirmed' AND deleted_at IS NULL
        RETURNING *
      `;
      if (updated.length === 0) return staleResponse();
      return Response.json({ booking: updated[0] });
    }

    if (action === "reschedule") {
      // The business moves a live booking (drag on the calendar). start_at + end_at are absolute instants;
      // appointment_date / appointment_time follow them in the provider's zone. The owner gets a
      // booking_rescheduled bell (0174) — isolated, so an unapplied migration never fails the move.
      if (currentStatus !== "requested" && currentStatus !== "confirmed") {
        return Response.json(
          { error: "Only a requested or confirmed booking can be moved" },
          { status: 409 },
        );
      }
      const range = validateRange(body.start_at, body.end_at);
      if (range.error) {
        return Response.json(
          { error: "A valid new start and end time are required", code: range.error },
          { status: 400 },
        );
      }
      const startIso = range.start.toISOString();
      const endIso = range.end.toISOString();
      const wall = wallClockIn(range.start, rows[0].provider_time_zone);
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
            WHERE id = ${appointmentId} AND provider_id = ${providerId}
              AND booking_status IN ('requested', 'confirmed') AND deleted_at IS NULL
            RETURNING *
          `,
        );
      } catch (e) {
        // idx_vet_appointments_no_double_book (0030): the assigned staff member already has a booking then.
        if (e?.code === "23505") {
          return Response.json(
            { error: "That time is already taken by another booking.", code: "slot_taken" },
            { status: 409 },
          );
        }
        throw e;
      }
      if (updated.length === 0) return staleResponse();
      const unchanged =
        rows[0].start_at && new Date(rows[0].start_at).getTime() === range.start.getTime() &&
        rows[0].end_at && new Date(rows[0].end_at).getTime() === range.end.getTime();
      if (!unchanged) {
        await safeNotifyIsolated({
          recipient: rows[0].owner_user_id,
          actor: userId,
          type: "booking_rescheduled",
          subjectRef: String(appointmentId),
          body: bookingNotifyBody({
            service: rows[0].service_name ?? null,
            provider: rows[0].provider_name ?? null,
            date: wall.date,
            time: wall.time,
          }),
        });
      }
      return Response.json({ booking: updated[0] });
    }

    // action === "assign" — stand-alone assign on a requested/confirmed booking.
    if (currentStatus !== "requested" && currentStatus !== "confirmed") {
      return Response.json(
        { error: "Only a requested or confirmed booking can be assigned" },
        { status: 409 },
      );
    }
    const err = await assertActiveStaff(staffUserId);
    if (err) {
      return Response.json({ error: err.error }, { status: err.status });
    }
    const updated = await sql`
      UPDATE vet_appointments
      SET staff_user_id = ${staffUserId}, updated_at = NOW()
      WHERE id = ${appointmentId} AND provider_id = ${providerId}
      AND booking_status IN ('requested', 'confirmed') AND deleted_at IS NULL
      RETURNING *
    `;
    if (updated.length === 0) return staleResponse();
    return Response.json({ booking: updated[0] });
  } catch (error) {
    if (error.status === 403) {
      return Response.json({ error: error.message }, { status: 403 });
    }
    console.error(
      "[PATCH /api/providers/[id]/bookings/[appointmentId]] Error:",
      error.message,
    );
    return Response.json(
      { error: "Failed to update booking" },
      { status: 500 },
    );
  }
}

// RLS R1-rollout: identity-scoped wrappers (docs/rls-hardening.md). Handler
// bodies are unchanged — only their DB connection is now request-scoped.
const wrappedPATCH = withRequestContext(PATCH);
export { wrappedPATCH as PATCH };
