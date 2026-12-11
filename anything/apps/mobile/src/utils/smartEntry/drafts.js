// Quick add drafts and history, on this phone, per signed-in user (AsyncStorage, like voiceConsent and voiceMode; sign-out
// and account deletion remove them, see utils/accountStorage).
//
//   draft      what was said (and, after Review, the proposal with the owner's edits and answers), saved as it changes, so
//              leaving the app or the screen never loses it. The Voice tab lists drafts to continue or delete.
//   submitted  after Save: what was said and what was saved, newest first, so the owner can find it again. The records
//              themselves live in Health (edited or deleted there); deleting a history entry only removes it from this list.
//
// Nothing here goes to the server. At most MAX_DRAFTS drafts and MAX_HISTORY submitted entries are kept; older ones drop.

import AsyncStorage from "@react-native-async-storage/async-storage";

export const DRAFTS_PREFIX = "pawpi.quickAddDrafts.";
export const MAX_DRAFTS = 20;
export const MAX_HISTORY = 50;

const keyFor = (userId) => `${DRAFTS_PREFIX}${userId}`;
const hasUser = (userId) => userId !== undefined && userId !== null && userId !== "";

/** A fresh id for a new entry. */
export const newEntryId = () => `qa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/** Never throws. @returns {Promise<object[]>} every entry, newest first */
export async function readEntries(userId) {
  if (!hasUser(userId)) return [];
  try {
    const raw = await AsyncStorage.getItem(keyFor(userId));
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((e) => e && typeof e.id === "string") : [];
  } catch {
    return [];
  }
}

async function write(userId, list) {
  const drafts = list.filter((e) => e.status !== "submitted").slice(0, MAX_DRAFTS);
  const history = list.filter((e) => e.status === "submitted").slice(0, MAX_HISTORY);
  const kept = [...drafts, ...history].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  try {
    await AsyncStorage.setItem(keyFor(userId), JSON.stringify(kept));
  } catch {
    // not saved this time; the next change tries again
  }
}

/**
 * Save (or replace) one entry. NEVER throws.
 *   entry: { id, status: "draft"|"submitted", text, review?, petId?, savedItems? }
 */
export async function saveEntry(userId, entry, now = Date.now()) {
  if (!hasUser(userId) || !entry?.id) return;
  const list = await readEntries(userId);
  const others = list.filter((e) => e.id !== entry.id);
  const before = list.find((e) => e.id === entry.id);
  await write(userId, [{ ...entry, createdAt: before?.createdAt ?? now, updatedAt: now }, ...others]);
}

/** Remove one entry. NEVER throws. */
export async function deleteEntry(userId, id) {
  if (!hasUser(userId)) return;
  const list = await readEntries(userId);
  await write(userId, list.filter((e) => e.id !== id));
}

/** One entry by id, or null. */
export async function readEntry(userId, id) {
  return (await readEntries(userId)).find((e) => e.id === id) ?? null;
}
