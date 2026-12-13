// events.lat / events.lng are Postgres numeric, which the driver returns as strings ("-34.45").
// The app checks coordinates with Number.isFinite, so string coords hid the map and "Directions".
// Every events response goes through withNumericCoords.

export function toCoord(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

export function validCoord(v, max) {
  return v === null || (Number.isFinite(v) && Math.abs(v) <= max);
}

export function withNumericCoords(event) {
  if (!event) return event;
  const lat = toCoord(event.lat);
  const lng = toCoord(event.lng);
  return {
    ...event,
    lat: Number.isFinite(lat) ? lat : null,
    lng: Number.isFinite(lng) ? lng : null,
  };
}
