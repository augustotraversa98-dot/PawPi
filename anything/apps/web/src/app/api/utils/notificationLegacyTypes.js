import { REPORT_PRESET_COPY } from "@/app/api/utils/reportPresetCopy";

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
export const NOTIFICATION_TYPES_VERSION = 3;

export const LEGACY_TYPE_ALIASES = {
  // 0200: the unpaid booking's payment hold ran out and the slot was released.
  booking_payment_expired: "booking_cancelled",
  // 0201: the booking was cancelled and its payment refunded.
  booking_refunded: "booking_cancelled",
};

// Version 3 (0207): the moderation notifications. No older type fits them, so an older build keeps the type but gets
// a plain sentence instead of the JSON body (it shows a plain body as is; JSON reads "New activity").
const REPORT_TYPES_SINCE = 3;
const REPORT_TYPES = new Set(["report_received", "report_resolved", "content_removed"]);
const REPORT_SENTENCES = {
  en: {
    report_received: "Someone reported content. Review it in the moderation console.",
    content_removed: "We removed something you posted because it goes against our Community Guidelines.",
    actioned: "Thanks for your report. We removed the content because it goes against our Community Guidelines.",
    dismissed: "Thanks for your report. We reviewed it and it doesn't go against our Community Guidelines.",
    note: (note) => ` Note from our team: “${note}”`,
  },
  es: {
    report_received: "Alguien reportó contenido. Revisalo en la consola de moderación.",
    content_removed: "Eliminamos algo que publicaste porque no cumple nuestras Normas comunitarias.",
    actioned: "Gracias por tu reporte. Eliminamos el contenido porque no cumple nuestras Normas comunitarias.",
    dismissed: "Gracias por tu reporte. Lo revisamos y no va en contra de nuestras Normas comunitarias.",
    note: (note) => ` Nota de nuestro equipo: “${note}”`,
  },
};

/** Pure: the plain sentence an older build shows for a moderation notification row, in `locale`. */
export function legacyReportSentence(row, locale) {
  const c = REPORT_SENTENCES[locale === "en" ? "en" : "es"];
  if (row?.type === "report_received") return c.report_received;
  if (row?.type === "content_removed") return c.content_removed;
  let payload = null;
  try {
    payload = typeof row?.body === "string" ? JSON.parse(row.body) : null;
  } catch {
    payload = null;
  }
  const lang = locale === "en" ? "en" : "es";
  const preset = REPORT_PRESET_COPY[lang][payload?.preset];
  const base = (payload?.outcome === "actioned" ? c.actioned : c.dismissed) + (preset ? ` ${preset}` : "");
  const note = typeof payload?.note === "string" ? payload.note.trim() : "";
  return note ? base + c.note(note) : base;
}

/** Pure: the client's declared notification-types version from the request URL (0 when absent or invalid). */
export function clientTypesVersion(searchParams) {
  const v = parseInt(searchParams?.get?.("types") || "0", 10);
  return Number.isInteger(v) && v > 0 ? v : 0;
}

/** Pure: rows as an older client can render them. Rows of types it knows are returned unchanged. */
export function aliasForLegacyClient(rows, typesVersion, { locale = "es" } = {}) {
  if (typesVersion >= NOTIFICATION_TYPES_VERSION || !Array.isArray(rows)) return rows;
  return rows.map((row) => {
    if (typesVersion < REPORT_TYPES_SINCE && REPORT_TYPES.has(row?.type)) {
      return { ...row, body: legacyReportSentence(row, locale) };
    }
    const alias = typesVersion < 2 ? LEGACY_TYPE_ALIASES[row?.type] : null;
    return alias ? { ...row, type: alias } : row;
  });
}
