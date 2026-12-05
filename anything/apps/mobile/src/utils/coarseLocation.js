// Coarsen the device's position before it leaves the phone for a "what's near me" browse query (R6-1-05).
//
// Lost & Found and social-walk discovery only need a ~25 km bounding box, but they sent the exact GPS fix
// (house-level, often the person's home) in the URL query string, where it lands in proxy / server request
// logs. Three decimals is ~110 m: invisible to a 25 km search, but no longer a street address.
// Flows that SHARE a position on purpose (walker tracking, pickup point, sightings, the lost pet's last-seen
// pin) are not browse queries and are unchanged.

export const BROWSE_DECIMALS = 3;

export function coarseCoord(value, decimals = BROWSE_DECIMALS) {
  if (value == null || value === "" || typeof value === "boolean") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

/** { lat, lng } rounded for a browse query (null-safe). */
export function coarseLocation(location, decimals = BROWSE_DECIMALS) {
  if (!location) return null;
  const lat = coarseCoord(location.lat, decimals);
  const lng = coarseCoord(location.lng, decimals);
  return lat == null || lng == null ? null : { lat, lng };
}
