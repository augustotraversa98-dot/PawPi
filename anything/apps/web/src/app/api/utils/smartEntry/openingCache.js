// The opening line PawPi speaks when the Voice tab's conversation starts, kept for the rest of the day.
//
// Why: the opening is the one turn nobody asked for. A mis-tap on the big mic button used to cost a model
// call, and Tats's objection was exactly that ("people may click on it by mistake, causing frustration and
// token consumption"). Tapping again the same day should be free rather than guarded by a confirm step,
// because a confirm step is the friction we remove everywhere else.
//
// Freshness beats a flat per-day cache: the opening says what is MISSING from the pet's file, so if the owner
// adds the vaccines it just asked about and taps again, a day-old line would be wrong. The key therefore
// carries a fingerprint of everything the opening is written from (the pet row and the known topics), so the
// line is reused only while the answer would be the same, and is recomputed the moment the file changes.
//
// In memory only, like utils/geocode.js: bounded, never written to the database and never logged. The line
// itself carries the owner's first name and the pet's name, so it must not outlive the process or the day.

import { createHash } from "node:crypto";

export const CACHE_MAX = 500;

const cache = new Map(); // key → say

/** Everything the opening is written from, as one short hash. */
function fingerprint(pet, topics) {
  return createHash("sha1").update(JSON.stringify({ pet: pet ?? null, topics: topics ?? null })).digest("hex").slice(0, 16);
}

/**
 * The cache key for one owner's opening about one pet, on one day, in one language, against one state of the
 * file. Returns null when anything needed is missing, so the caller simply does not cache.
 */
export function openingKey({ userId, petId, locale, today, pet, topics }) {
  if (!userId || !petId || !locale || !today) return null;
  return `${userId}:${petId}:${locale}:${today}:${fingerprint(pet, topics)}`;
}

/** The line kept for this key, or null. Reading it marks it as the most recently used. */
export function readOpening(key) {
  if (!key || !cache.has(key)) return null;
  const say = cache.get(key);
  cache.delete(key);
  cache.set(key, say);
  return say;
}

/** Keep this line for the key, dropping the least recently used once the cache is full. */
export function keepOpening(key, say) {
  if (!key || typeof say !== "string" || !say) return;
  cache.delete(key);
  cache.set(key, say);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

/** Tests only. */
export function clearOpenings() {
  cache.clear();
}
