// Interpolation, plurals and locale-aware formatting for the provider panel. Pure functions that take the language,
// so they work in components and in plain modules. Spanish is es-AR, dd/MM/yyyy and a 24 h clock; both languages
// use a 24 h clock.

const NUMBER_LOCALE = { es: "es-AR", en: "en-US" };
const DATE_LOCALE = { es: "es-AR", en: "en-GB" };

/** "Hola {name}" + { name } → "Hola Ana". Values are inserted as text. */
export function fill(template, values = {}) {
  return String(template).replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? ""));
}

/** `forms` is { one, other }; `{count}` and any extra values are filled in. */
export function plural(forms, count, lang, values = {}) {
  const category = new Intl.PluralRules(DATE_LOCALE[lang]).select(Number(count) || 0);
  return fill(forms[category] ?? forms.other, { count, ...values });
}

export function formatNumber(value, lang, options) {
  return new Intl.NumberFormat(NUMBER_LOCALE[lang], options).format(Number(value) || 0);
}

/**
 * THE price format of the panel (every screen goes through here, so a price reads the same everywhere).
 * Integer cents → pesos as "$ 1.250" / "$ 1.250,50" (es) and "$1,250" / "$1,250.50" (en): the "$" sign, the
 * language's grouping, and decimals only when there are cents, like the app and the public site. Another currency
 * keeps its code so it is never mistaken for pesos: "USD 1.250" (es) / "USD 1,250" (en). Missing currency = ARS.
 */
export function formatMoney(cents, currency, lang) {
  const code = String(currency || "ARS").toUpperCase(); // i18n-ok: currency code
  const value = (Number(cents) || 0) / 100;
  const decimals = Math.round(Number(cents) || 0) % 100 === 0 ? 0 : 2;
  try {
    return new Intl.NumberFormat(NUMBER_LOCALE[lang] ?? NUMBER_LOCALE.es, {
      style: "currency",
      currency: code,
      currencyDisplay: code === "ARS" ? "narrowSymbol" : "code", // i18n-ok: Intl option
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(value);
  } catch {
    // An unknown currency code: plain number after the code.
    return `${code} ${formatNumber(value, lang, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
  }
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n) => String(n).padStart(2, "0");

/**
 * A calendar date. A "YYYY-MM-DD" string is a wall-clock day and never shifts with the time zone; anything else is
 * read as an instant, in `options.timeZone` or the browser's zone.
 * Without Intl date options: "31/12/2026" (es) / "2026-12-31" (en). With them ({ day, month, year, weekday }),
 * the locale's wording. "" when there is no readable date.
 */
export function formatDate(value, lang, options = {}) {
  if (value == null || value === "") return "";
  const dayOnly = typeof value === "string" && DATE_ONLY.test(value);
  const date = new Date(dayOnly ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(date.getTime())) return "";
  const { timeZone, ...shape } = options;
  const zone = dayOnly ? { timeZone: "UTC" } : timeZone ? { timeZone } : {};
  if (Object.keys(shape).length > 0) {
    return new Intl.DateTimeFormat(DATE_LOCALE[lang], { ...shape, ...zone }).format(date);
  }
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", ...zone })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return lang === "es"
    ? `${parts.day}/${parts.month}/${parts.year}`
    : `${parts.year}-${parts.month}-${parts.day}`;
}

// PawPi's businesses are in Argentina: the day a moment falls on, unless the business set another zone.
export const PANEL_TIME_ZONE = "America/Argentina/Buenos_Aires"; // i18n-ok: IANA zone

// A date column the API sent as midnight UTC ("2026-06-16T00:00:00.000Z" is how a DATE serializes): a calendar day.
const MIDNIGHT_UTC = /^(\d{4}-\d{2}-\d{2})T00:00:00(\.0+)?(Z|\+00:?00)$/;

/**
 * The calendar day of a stored value, in the business's own time zone: "16/06/2026" (es) / "2026-06-16" (en).
 * A moment (a timestamp such as created_at) is turned into the day it was THERE: a payment at 22:30 in Buenos Aires
 * is 01:30 UTC the next day, and cutting the UTC text ("…T01:30Z".slice(0, 10)) showed that next day. A plain date
 * ("2026-06-16", or a DATE sent as midnight UTC) is a wall-clock day and never moves. "" when unreadable.
 */
export function formatDay(value, lang, timeZone = PANEL_TIME_ZONE) {
  if (value == null || value === "") return "";
  const text = String(value);
  if (DATE_ONLY.test(text)) return formatDate(text, lang);
  const midnight = MIDNIGHT_UTC.exec(text);
  if (midnight) return formatDate(midnight[1], lang);
  return formatDate(value, lang, { timeZone: timeZone || PANEL_TIME_ZONE });
}

/** "14:30". A "14:30[:00]" string is a wall-clock time and is kept as written. */
export function formatTime(value, { timeZone } = {}) {
  if (value == null || value === "") return "";
  const wall = typeof value === "string" && value.match(/^(\d{1,2}):(\d{2})(:\d{2}(\.\d+)?)?$/);
  if (wall) return `${pad(wall[1])}:${wall[2]}`;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

/** An instant as "31/12/2026 · 14:30". */
export function formatDateTime(value, lang, { timeZone } = {}) {
  const date = formatDate(value, lang, timeZone ? { timeZone } : {});
  return date ? `${date} · ${formatTime(value, { timeZone })}` : "";
}

/** "2026-07" → "07/2026" (es); English keeps the value. */
export function formatMonth(value, lang) {
  const match = String(value ?? "").match(/^(\d{4})-(\d{2})$/);
  return match && lang === "es" ? `${match[2]}/${match[1]}` : String(value ?? "");
}

/** The twelve months, by name and in order: "June" (es: "Junio"). */
export function monthNames(lang) {
  const format = new Intl.DateTimeFormat(lang === "es" ? "es-AR" : "en-US", { month: "long" });
  return Array.from({ length: 12 }, (_, month) => {
    const name = format.format(new Date(2026, month, 1));
    return name[0].toUpperCase() + name.slice(1);
  });
}
