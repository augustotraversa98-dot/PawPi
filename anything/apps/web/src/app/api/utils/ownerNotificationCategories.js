// Notifications v2 — the PET-OWNER notification preference catalog (docs/notifications-v2-design.md).
//
// Stored in the existing notification_prefs table (0108: user_id, category, enabled), so adding a category
// never needs a migration. Business categories live in notificationCategories.js and are untouched.
//
// `channel`      'email' | 'push'
// `promotional`  App Store guideline 4.5.4: promotional pushes/emails need EXPLICIT opt-in, so promotional
//                categories default OFF; transactional ones (something the owner asked for or a reply to their
//                own action) default ON.
// A category is exposed by GET/PUT /api/notification-prefs only while NOTIF_V2_ENABLED is on.

export const OWNER_NOTIFICATION_CATALOG = [
  // PR 3c — TRANSACTIONAL: a reply to something the owner did or asked for. Default ON.
  { key: "owner_bookings", channel: "push", promotional: false, defaultEnabled: true },
  { key: "owner_adoption", channel: "push", promotional: false, defaultEnabled: true },
  { key: "owner_walk_requests", channel: "push", promotional: false, defaultEnabled: true },
  { key: "owner_lost_alerts", channel: "push", promotional: false, defaultEnabled: true },
  // A DM from another owner. Transactional (someone is talking to you right now). Default ON.
  { key: "owner_messages", channel: "push", promotional: false, defaultEnabled: true },
  // Family sharing (PR 4): someone invited you / accepted / declined / left, your access was removed, a shared dog's owner deleted their
  // account. Transactional (a reply to something you did, or an event that changes what you can reach). Default ON.
  { key: "owner_sharing", channel: "push", promotional: false, defaultEnabled: true },
  // A document the owner uploaded or forwarded was read and is waiting for them to check it (0220). Transactional:
  // it only ever follows something they sent us themselves. Default ON.
  { key: "owner_records", channel: "push", promotional: false, defaultEnabled: true },
  // Pack streaks (unit E7): a friend invited you, accepted your invite, or sent a boop. Transactional
  // (a reply to something you or a friend did). Default ON.
  { key: "owner_pack_streaks", channel: "push", promotional: false, defaultEnabled: true },
  // The answer to a report the owner filed: a moderator removed the content or kept it up (0207). Transactional.
  { key: "owner_reports", channel: "push", promotional: false, defaultEnabled: true },
  // PROMOTIONAL (opt-in, default OFF):
  { key: "winback_email", channel: "email", promotional: true, defaultEnabled: false },
  // PR 3b — the weekly digest and the win-back become a real PHONE push only for owners who opt in.
  { key: "weekly_digest_push", channel: "push", promotional: true, defaultEnabled: false },
  { key: "winback_push", channel: "push", promotional: true, defaultEnabled: false },
];

export const OWNER_NOTIFICATION_CATEGORIES = OWNER_NOTIFICATION_CATALOG.map((c) => c.key);

const BY_KEY = Object.fromEntries(OWNER_NOTIFICATION_CATALOG.map((c) => [c.key, c]));

export function isOwnerNotificationCategory(category) {
  return typeof category === "string" && Object.prototype.hasOwnProperty.call(BY_KEY, category);
}

/** Effective value when the owner has no stored row: transactional ON, promotional OFF. */
export function ownerCategoryDefault(category) {
  return BY_KEY[category]?.defaultEnabled === true;
}

/** { category: boolean } for every owner category, from a Map/Object of stored rows. */
export function resolveOwnerPrefs(stored) {
  const get = (k) => (stored instanceof Map ? stored.get(k) : stored?.[k]);
  const out = {};
  for (const c of OWNER_NOTIFICATION_CATALOG) {
    const v = get(c.key);
    out[c.key] = typeof v === "boolean" ? v : c.defaultEnabled;
  }
  return out;
}
