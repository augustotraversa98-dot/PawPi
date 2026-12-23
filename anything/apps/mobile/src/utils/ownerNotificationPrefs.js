// ownerNotificationPrefs — SERVER-backed pet-owner notification preferences (notifications v2).
//
// GET/PUT /api/notification-prefs also carries the owner categories (today: the win-back EMAIL consent) AND
// quiet_hours in the SAME response. The server only includes those keys while its NOTIF_V2_ENABLED flag is
// on, so their absence is how this app knows to hide the controls (no fake switch against a backend that
// ignores it). Never throws.
//
// getOwnerNotificationPrefs and getQuietHours both read this one response — AppSettings calls them together
// on mount, so they share the in-flight request instead of firing two round trips for data the server already
// sends in one. (Two separate requests used to mean the owner rows and the quiet-hours row could pop in at
// different moments instead of together.)
let inFlightPrefsFetch = null;

function fetchNotificationPrefsPayload() {
  if (!inFlightPrefsFetch) {
    inFlightPrefsFetch = fetch("/api/notification-prefs")
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null)
      .finally(() => {
        inFlightPrefsFetch = null;
      });
  }
  return inFlightPrefsFetch;
}

/**
 * @returns {Promise<Record<string, boolean> | null>} the owner prefs, or null when the server does not offer them
 */
export async function getOwnerNotificationPrefs() {
  const data = await fetchNotificationPrefsPayload();
  const owner = data && typeof data.owner_prefs === "object" ? data.owner_prefs : null;
  return owner && Object.keys(owner).length > 0 ? owner : null;
}

/**
 * Persist one owner category. Resolves true when the server accepted it.
 * @param {string} category
 * @param {boolean} enabled
 */
export async function setOwnerCategoryEnabled(category, enabled) {
  try {
    const res = await fetch("/api/notification-prefs", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ category, enabled: !!enabled }),
    });
    return !!res.ok;
  } catch {
    return false;
  }
}

// ── Quiet hours (notifications v2, PR 3c) ──────────────────────────────────────────────────────────────────
// While the owner's local clock is inside the window the SERVER does not ring their phone (the in-app inbox is
// unaffected). Default 22:00-08:00, on. GET /api/notification-prefs omits `quiet_hours` while the server flag
// is off, which is how the app knows to hide the control (null here). The dedicated /quiet-hours GET is unused
// now (PUT still goes there, below) — read from the shared payload instead of a second round trip.

/** @returns {Promise<{enabled:boolean,start:number,end:number}|null>} */
export async function getQuietHours() {
  const d = (await fetchNotificationPrefsPayload())?.quiet_hours;
  if (typeof d?.enabled !== "boolean" || !Number.isInteger(d.start) || !Number.isInteger(d.end)) return null;
  return { enabled: d.enabled, start: d.start, end: d.end };
}

/**
 * Persist a partial quiet-hours change ({enabled?, start?, end?}). Resolves the saved settings, or null on failure.
 */
export async function setQuietHours(patch) {
  try {
    const res = await fetch("/api/notification-prefs/quiet-hours", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (!res.ok) return null;
    const d = await res.json();
    if (typeof d?.enabled !== "boolean") return null;
    return { enabled: d.enabled, start: d.start, end: d.end };
  } catch {
    return null;
  }
}

/** "22" -> "22:00" (24-hour clock, as everywhere else in the app). */
export function formatHour(h) {
  return `${String(((h % 24) + 24) % 24).padStart(2, "0")}:00`;
}
