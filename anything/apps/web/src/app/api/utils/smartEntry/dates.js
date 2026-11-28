// Calendar dates as "YYYY-MM-DD" strings (they compare correctly as text). All arithmetic is UTC calendar arithmetic: a
// Smart Entry date is a day on the owner's calendar, never an instant.

/** "YYYY-MM-DD" when the value is exactly that and names a real day, else null. */
export function realDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? "").trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const check = new Date(Date.UTC(y, mo - 1, d));
  const same = check.getUTCFullYear() === y && check.getUTCMonth() === mo - 1 && check.getUTCDate() === d;
  return same ? m[0] : null;
}

const toUtc = (day) => {
  const [y, m, d] = day.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
const fromUtc = (ms) => new Date(ms).toISOString().slice(0, 10);

export function addDays(day, days) {
  return fromUtc(toUtc(day) + days * 86400000);
}

/** The same day of the month `months` later, clamped to that month's last day (31 Jan + 1 → 28/29 Feb). */
export function addMonths(day, months) {
  const [y, m, d] = day.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return fromUtc(Date.UTC(y, m - 1 + months, Math.min(d, last)));
}

export function daysBetween(from, to) {
  return Math.round((toUtc(to) - toUtc(from)) / 86400000);
}

export function weekdayName(day) {
  return new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(new Date(toUtc(day)));
}

/** A date inside a sentence for the owner: 03/03/2027 in Spanish, Mar 3, 2027 in English. */
export function displayDate(day, locale) {
  const options =
    locale === "es"
      ? { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }
      : { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" };
  return new Intl.DateTimeFormat(locale === "es" ? "es-AR" : "en-US", options).format(new Date(toUtc(day)));
}
