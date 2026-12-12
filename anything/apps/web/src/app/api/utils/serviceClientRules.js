import sql from "@/app/api/utils/sql";

// Per-service switches (0201): may CLIENTS cancel / reschedule a booking of this service themselves?
//   client_can_cancel      default true  — a paid booking cancelled by the client is refunded by the business.
//   client_can_reschedule  default false — the client moves the booking to another open slot.
// Read through to_jsonb so it works before 0201 is applied (the defaults then apply).
export const SERVICE_RULE_DEFAULTS = { client_can_cancel: true, client_can_reschedule: false };

/** The rules of one service row (or row-shaped jsonb fields). A missing service → the defaults. Pure. */
export function serviceRules(row) {
  const pick = (key) => {
    const v = row?.[key];
    if (v === true || v === "true") return true;
    if (v === false || v === "false") return false;
    return SERVICE_RULE_DEFAULTS[key];
  };
  return { client_can_cancel: pick("client_can_cancel"), client_can_reschedule: pick("client_can_reschedule") };
}

export async function loadServiceRules(serviceId) {
  if (serviceId == null) return { ...SERVICE_RULE_DEFAULTS };
  const rows = await sql`
    SELECT to_jsonb(ps)->>'client_can_cancel' AS client_can_cancel,
           to_jsonb(ps)->>'client_can_reschedule' AS client_can_reschedule
    FROM provider_services ps
    WHERE ps.id = ${serviceId}
    LIMIT 1
  `;
  return serviceRules(rows[0]);
}

/** Are the 0201 columns there yet? Checked before writing them (a failed statement would abort the request). */
export async function serviceRuleColumnsExist() {
  const rows = await sql`
    SELECT count(*)::int AS n FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'provider_services'
      AND column_name IN ('client_can_cancel', 'client_can_reschedule')
  `;
  return rows?.[0]?.n === 2;
}

/**
 * What the OWNER may do with one of their bookings, for the booking screen. Pure.
 *   can_cancel      an upcoming business booking whose service allows it (a released / declined payment has nothing
 *                   left to cancel).
 *   can_reschedule  same, for services that allow moving.
 *   refund_pending  the owner cancelled a booking paid online: the business decides the refund.
 */
export function clientChangeOptions(booking, rules) {
  const upcoming =
    booking?.provider_id != null && (booking.booking_status === "requested" || booking.booking_status === "confirmed");
  const unpaidClosed = booking?.payment_state === "expired" || booking?.payment_state === "failed";
  return {
    can_cancel: upcoming && !unpaidClosed && rules.client_can_cancel === true,
    // An unpaid hold is paid first (or lapses); moving it would re-hold a slot nobody paid for.
    can_reschedule:
      upcoming && !unpaidClosed && booking?.payment_state !== "awaiting" && rules.client_can_reschedule === true,
    refund_pending: booking?.booking_status === "cancelled" && booking?.payment_state === "paid",
  };
}
