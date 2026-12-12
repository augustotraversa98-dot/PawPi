// The 503 a checkout answers when the platform's keys for a payment rail are not set (PaymentsNotConfiguredError).
// The app shows `error` as it comes, so it is a plain sentence in the caller's language (utils/rateLimit.js pickLocale),
// never the env-key wording of the error itself; both languages are included as well.
import { pickLocale } from "../rateLimit";

export const PAYMENTS_NOT_CONFIGURED_CODE = "payments_not_configured";

const MESSAGES = {
  en: "Online payments aren't available yet. Nothing was charged.",
  es: "Los pagos en línea todavía no están disponibles. No se cobró nada.",
};

// `cause` (optional) says WHY on the server log only: the error name + its message, which names the missing setting
// (e.g. "PAYMENTS_TOKEN_KEY is not set") and never carries a key, token or value. Without it a 503 was silent in the logs.
export function paymentsUnavailableResponse(request, cause) {
  console.warn(
    "[payments] not configured (503):",
    cause ? `${cause.name ?? "Error"}: ${cause.message ?? ""}` : "rail keys missing",
  );
  return Response.json(
    {
      error: MESSAGES[pickLocale(request)],
      code: PAYMENTS_NOT_CONFIGURED_CODE,
      message_en: MESSAGES.en,
      message_es: MESSAGES.es,
    },
    { status: 503 },
  );
}
