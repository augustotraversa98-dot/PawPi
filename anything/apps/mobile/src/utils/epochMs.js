// expo-notifications gives a delivered notification's `date` in SECONDS on iOS and in milliseconds on Android. Read as
// milliseconds, an iOS value lands in January 1970 (the bell showed "21/1/1970" on reminder rows, 1.0.7 TestFlight).

// Any real epoch-milliseconds value is far above this (it is 2001-09-09 in seconds, mid-April 1970 in milliseconds).
const SECONDS_CEILING = 1e10;

/** Pure: a timestamp (number, numeric string, ISO string or Date) in epoch milliseconds, or NaN. Seconds become ms. */
export function toEpochMs(value) {
  if (value == null || value === "") return NaN;
  const n = typeof value === "number" ? value : Number(value);
  const ms = Number.isFinite(n) ? n : new Date(value).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return NaN;
  return ms < SECONDS_CEILING ? ms * 1000 : ms;
}

/**
 * Pure: an ISO timestamp that was saved from a seconds value read as milliseconds (so it sits in early 1970), put back
 * where it belongs. Any other value is returned unchanged.
 */
export function repairEpochIso(iso) {
  const ms = new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms <= 0 || ms >= SECONDS_CEILING) return iso;
  return new Date(ms * 1000).toISOString();
}
