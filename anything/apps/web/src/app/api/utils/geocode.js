// Turn a typed business address into map coordinates, server-side, with the free OpenStreetMap
// Nominatim service (the same one the mobile area filter uses; no API key, no bill).
//
// Nominatim's usage policy: a descriptive User-Agent, at most one request per second for the whole
// app, and cache results. So: one shared queue spaces upstream calls >= 1.1 s apart, answers are kept
// in a small in-memory cache, and only an explicit "address entered" moment calls this (never per
// keystroke). It never throws: no match, a timeout or an upstream error all come back as null, and the
// caller says "not found" instead of inventing a spot.

const NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search";
const USER_AGENT = "PawPi/1.0 (business locations; https://pawpi.info)";
const MIN_GAP_MS = 1100;
const TIMEOUT_MS = 6000;
const CACHE_MAX = 300;

const cache = new Map(); // key → { lat, lng, label } | null
let nextSlot = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Reserve the next free upstream slot and wait for it.
async function waitForSlot(now = Date.now) {
  const t = now();
  const slot = Math.max(t, nextSlot);
  nextSlot = slot + MIN_GAP_MS;
  if (slot > t) await sleep(slot - t);
}

export function cleanQuery(text) {
  return String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
}

// A short, readable label: the first few parts of Nominatim's long display_name.
export function shortLabel(displayName, fallback) {
  const parts = String(displayName || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length ? parts.slice(0, 4).join(", ") : fallback;
}

export async function geocodeAddress(text, { lang = "es", fetchImpl = fetch } = {}) {
  const query = cleanQuery(text);
  if (query.length < 3) return null;
  const language = lang === "en" ? "en" : "es";
  const key = `${language}|${query.toLowerCase()}`;
  if (cache.has(key)) return cache.get(key);

  let result = null;
  try {
    await waitForSlot();
    const url =
      `${NOMINATIM_SEARCH_URL}?format=jsonv2&limit=1&addressdetails=0` +
      `&accept-language=${language}&q=${encodeURIComponent(query)}`;
    const res = await fetchImpl(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null; // not cached: may work next time
    const data = await res.json();
    const top = Array.isArray(data) ? data[0] : null;
    const lat = Number(top?.lat);
    const lng = Number(top?.lon);
    if (top && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      result = {
        lat: Math.round(lat * 1e6) / 1e6,
        lng: Math.round(lng * 1e6) / 1e6,
        label: shortLabel(top.display_name, query),
      };
    }
  } catch (err) {
    console.warn("[geocode] lookup failed:", err?.message);
    return null; // not cached
  }

  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, result);
  return result;
}

// Tests only.
export function __resetGeocodeForTests() {
  cache.clear();
  nextSlot = 0;
}
