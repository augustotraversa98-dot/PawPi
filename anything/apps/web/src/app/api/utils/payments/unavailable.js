// The 503 a checkout answers when the platform's keys for a payment rail are not set (PaymentsNotConfiguredError).
// The app shows `error` as it comes, so it is a plain sentence in the caller's language (utils/rateLimit.js pickLocale),
// never the env-key wording of the error itself; both languages are included as well.
import { pickLocale } from "../rateLimit";

export const PAYMENTS_NOT_CONFIGURED_CODE = "payments_not_configured";

const MESSAGES = {
  en: "Online payments aren't available yet. Nothing was charged.",
  es: "Los pagos en línea todavía no están disponibles. No se cobró nada.",
};

export function paymentsUnavailableResponse(request) {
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
