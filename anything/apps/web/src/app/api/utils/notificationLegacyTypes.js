// Older app builds (TestFlight / store builds made before a notification type existed) do not know that type. Their
// bell then falls back to the generic row: the actor's name, or "dueño/a" / "Pet parent" when there is no actor, and
// the raw JSON body underneath ({"service":"Chequeos","provider":"Vet Krauss",...}). That is what Tats saw on the
// 1.0.7 TestFlight build for the unpaid-booking notices (0200).
//
// So GET /api/notifications shows each newer type to a client that did not declare it under the closest type that
// client already renders. Both types below are about a booking that ended without the visit happening, and carry the
// same JSON body as the booking types ({ service, provider, date, time }), so an old build reads them as
// "Cancelada — Chequeos · 25/12 · 17:30 en Vet Krauss", true and readable. The row in the database is unchanged.
//
// A build that renders the new types sends ?types=<NOTIFICATION_TYPES_VERSION> (or higher) and gets them as stored.
// When a new type is added: render it in the app, add it here with its closest older type, and bump both versions.
export const NOTIFICATION_TYPES_VERSION = 2;

export const LEGACY_TYPE_ALIASES = {
  // 0200: the unpaid booking's payment hold ran out and the slot was released.
  booking_payment_expired: "booking_cancelled",
  // 0201: the booking was cancelled and its payment refunded.
  booking_refunded: "booking_cancelled",
};

/** Pure: the client's declared notification-types version from the request URL (0 when absent or invalid). */
export function clientTypesVersion(searchParams) {
  const v = parseInt(searchParams?.get?.("types") || "0", 10);
  return Number.isInteger(v) && v > 0 ? v : 0;
}

/** Pure: rows as an older client can render them. Rows of types it knows are returned unchanged. */
export function aliasForLegacyClient(rows, typesVersion) {
  if (typesVersion >= NOTIFICATION_TYPES_VERSION || !Array.isArray(rows)) return rows;
  return rows.map((row) => {
    const alias = LEGACY_TYPE_ALIASES[row?.type];
    return alias ? { ...row, type: alias } : row;
  });
}
