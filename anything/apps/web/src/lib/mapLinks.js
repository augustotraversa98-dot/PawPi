// Links that open a business address in a maps app. No key, no SDK: plain public URLs that Google Maps
// and Apple Maps document for this. Coordinates win when we have them (an exact pin); otherwise the
// address text is searched. Returns null when there is nothing to point at.

const hasCoords = (lat, lng) =>
  lat != null && lng != null && lat !== "" && lng !== "" &&
  Number.isFinite(Number(lat)) && Number.isFinite(Number(lng));

export function googleMapsUrl({ lat, lng, address } = {}) {
  if (hasCoords(lat, lng)) {
    return `https://www.google.com/maps/search/?api=1&query=${Number(lat)},${Number(lng)}`;
  }
  const q = String(address ?? "").trim();
  return q ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}` : null;
}

export function appleMapsUrl({ lat, lng, address, name } = {}) {
  const label = String(name || address || "").trim();
  if (hasCoords(lat, lng)) {
    const q = label ? `&q=${encodeURIComponent(label)}` : "";
    return `https://maps.apple.com/?ll=${Number(lat)},${Number(lng)}${q}`;
  }
  const q = String(address ?? "").trim();
  return q ? `https://maps.apple.com/?q=${encodeURIComponent(q)}` : null;
}
