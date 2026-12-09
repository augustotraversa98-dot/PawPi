// Who may use Smart Entry. The ONE server-side place that decides: every Smart Entry route (status, parse, transcribe) asks
// this, so a person it refuses never reaches a model.
//
// Two switches, both read on every call (not at import), so a test or a redeploy decides:
//   1. SMART_ENTRY_ENABLED (config.js) — off = nobody, whatever the list says.
//   2. SMART_ENTRY_ALLOWED_USERS — who gets in while the switch is on: a comma-separated list of user_profiles ids (never
//      the auth id), or exactly "*" for everyone. Unset or empty = NOBODY: only an explicit list or "*" lets anyone in.
//      Whitespace and tokens that are not a whole positive id are ignored. Never log the list or an id from it.
//
// No purchase path exists, so there is no plan to check, no upgrade card and no in-app purchase.
//
// TODO(pro-entitlement): when PawPi Pro exists, check the caller's entitlement (and any free uses per month, a decision still
// open) here, and keep the answer server-side.

import { isSmartEntryEnabled } from "./config";

const MAX_ID = 2147483647;
const EVERYONE = "*";

// The parsed list: "*" when everyone may use it, else a Set of user_profiles ids (empty = nobody).
export function smartEntryAllowedUsers() {
  const raw = process.env.SMART_ENTRY_ALLOWED_USERS;
  if (typeof raw !== "string") return new Set();
  if (raw.trim() === EVERYONE) return EVERYONE;
  const ids = new Set();
  for (const token of raw.split(",")) {
    const trimmed = token.trim();
    if (!/^\d+$/.test(trimmed)) continue;
    const id = Number(trimmed);
    if (id > 0 && id <= MAX_ID) ids.add(id);
  }
  return ids;
}

export async function canUseSmartEntry(userId) {
  if (userId === null || userId === undefined) return false;
  if (!isSmartEntryEnabled()) return false;
  const allowed = smartEntryAllowedUsers();
  if (allowed === EVERYONE) return true;
  const id = Number(userId);
  return Number.isInteger(id) && allowed.has(id);
}
