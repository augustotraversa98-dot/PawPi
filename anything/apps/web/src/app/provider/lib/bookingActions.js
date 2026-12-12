// Which actions may render for a booking, given its booking_status + (for
// telehealth) its session state. PURE — no mutations here; the caller wires the
// confirm/decline/cancel/assign/consult handlers. Shared so the bookings inbox and
// (PR-B) the calendar detail popover apply exactly the same rules.
//
// Rules:
//   requested  → Confirm, Decline, Assign, Open record
//   confirmed  → Mark as completed, Cancel, Assign, Open record; Join consult (telehealth);
//                End consult ONLY while the telehealth session is in_progress
//   declined / cancelled / completed → no state-changing or consult actions, except Refund on a cancelled
//                booking still marked paid
//                (Open record may still show when the booking has a pet)
//
// A still-requested booking is DECLINED, not cancelled — so Cancel is a
// confirmed-only action. End/Join consult require the booking to be confirmed:
// there is nothing to join or end on a request that was never accepted, nor on a
// declined/cancelled/completed one. Mark as completed (confirmed only) is what lets the owner leave a review:
// the server's "complete" action sets status='completed', the value the reviews gate reads.
export function bookingActions(row) {
  const status = row?.booking_status;
  const isTelehealth = row?.capability === "telehealth";
  return {
    canConfirm: status === "requested",
    canDecline: status === "requested",
    canCancel: status === "confirmed",
    canComplete: status === "confirmed",
    canAssign: status === "requested" || status === "confirmed",
    // A cancelled booking that was paid online: the business decides and sends the refund (Tats 2026-12-12).
    canRefund:
      (status === "cancelled" || status === "declined" || row?.status === "cancelled") &&
      row?.payment_state === "paid",
    canOpenRecord: row?.pet_id != null,
    canJoinConsult: isTelehealth && status === "confirmed",
    canEndConsult:
      isTelehealth &&
      status === "confirmed" &&
      row?.telehealth_session_id != null &&
      row?.telehealth_session_status === "in_progress",
  };
}
