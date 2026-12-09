/**
 * Shared date utilities for PawPi app
 *
 * These functions ensure consistent date handling across the app,
 * especially for daily update logic.
 */

/**
 * Get the local date string in YYYY-MM-DD format
 * Uses local timezone, not UTC
 *
 * @param {Date} date - Optional date object (defaults to now)
 * @returns {string} Date string in YYYY-MM-DD format
 */
export function getLocalPostDateString(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

/**
 * Normalize a post_date value from the database
 * Handles both YYYY-MM-DD strings and ISO timestamp strings
 *
 * @param {string|Date} value - Post date from database
 * @returns {string} Normalized date string in YYYY-MM-DD format
 */
export function normalizePostDate(value) {
  if (!value) return null;

  // post_date is a DATE column. It arrives as "YYYY-MM-DD" or, through the API driver, as that day's
  // UTC midnight ("2026-12-05T00:00:00.000Z"). Either way the calendar day is the leading
  // YYYY-MM-DD: reading the timestamp in local time moved it to the day before west of UTC
  // (Buenos Aires: Dec 4, 21:00), so today's post was never recognised as today's.
  if (typeof value === "string") {
    const m = /^(\d{4}-\d{2}-\d{2})(?:$|[T ])/.exec(value);
    if (m) return m[1];
  }

  // A Date object: its local calendar day
  try {
    const dateObj = typeof value === "string" ? new Date(value) : value;
    return getLocalPostDateString(dateObj);
  } catch (error) {
    console.error("[dateUtils] Error normalizing date:", error);
    return null;
  }
}
