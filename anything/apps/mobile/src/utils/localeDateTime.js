import { getI18n } from "react-i18next";
import { toValidDate } from "./canonicalDateTime";

// AUDIT A-34 — locale-aware display formatting for the Argentine audience.
//
// The app was littered with `toLocaleDateString("en-US", …)` and
// `toLocaleTimeString("en-US", { hour12: true })` — a US locale (MM/DD, AM/PM)
// for a Spanish-first Argentine product. These helpers pick the locale from the
// active i18n language and always use 24-hour time + day-first dates:
//   • Spanish  → es-AR  (dd/MM/yyyy, 24h, Spanish month/day names)
//   • English  → en-GB  (dd/MM/yyyy, 24h, English month/day names — Argentine
//                        date order kept, only the language of the names changes)
//
// Pass a Date or any value `new Date(...)` accepts. null / undefined / "" / 0 / an
// Invalid Date / the 1969-1970 epoch return "" (never "31 Dec 1969" or "Invalid Date"). Options mirror the standard
// Intl option bags so callers keep their existing weekday/month/day choices;
// hourCycle is forced to h23 (0–23) so a stray hour12:true can't reintroduce AM/PM
// and midnight renders 00:00, never 24:00.

export function currentDateLocale() {
  let lang = "es";
  try {
    lang = getI18n()?.language || "es";
  } catch {
    lang = "es"; // i18n not initialised (e.g. a unit test that mocks react-i18next)
  }
  return String(lang).toLowerCase().startsWith("es") ? "es-AR" : "en-GB";
}

// Locale for a native time wheel. It follows the locale's own clock and es-AR's is 12-hour on iOS, so it gets a 24-hour
// locale of the same language (the wheel shows numbers only).
export function timePickerLocale() {
  return currentDateLocale() === "es-AR" ? "es-ES" : "en-GB";
}

// hour12 in an options bag would override hourCycle, so it is dropped.
function without12h(options) {
  // eslint-disable-next-line no-unused-vars
  const { hour12, ...rest } = options || {};
  return rest;
}

// A number with a fixed count of decimals in the APP language: 4.5 -> "4,5" in Spanish, "4.5" in English
// (toFixed always writes "."). Non-numbers return "".
export function formatLocalDecimal(value, digits = 1) {
  const n = Number(value);
  if (value === null || value === undefined || value === "" || !Number.isFinite(n)) return "";
  const text = n.toFixed(digits); // no Intl: same output on every Hermes/ICU build, no grouping
  return currentDateLocale() === "es-AR" ? text.replace(".", ",") : text;
}

export function formatLocalTime(value, options) {
  const d = toValidDate(value);
  if (!d) return "";
  return d.toLocaleTimeString(currentDateLocale(), {
    hour: "2-digit",
    minute: "2-digit",
    ...without12h(options),
    hourCycle: "h23", // not hour12:false — some ICU builds render midnight as "24:00"
  });
}

export function formatLocalDate(value, options) {
  const d = toValidDate(value);
  if (!d) return "";
  return d.toLocaleDateString(currentDateLocale(), {
    day: "2-digit",
    month: "short",
    year: "numeric",
    ...without12h(options),
  });
}

export function formatLocalDateTime(value, options) {
  const d = toValidDate(value);
  if (!d) return "";
  return d.toLocaleString(currentDateLocale(), {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    ...without12h(options),
    hourCycle: "h23", // not hour12:false — some ICU builds render midnight as "24:00"
  });
}
