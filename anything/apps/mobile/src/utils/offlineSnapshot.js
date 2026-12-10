// Offline snapshots: the last good answer of the reads Health > Today needs, kept on the phone per signed-in user.
//
// WHY. Reminders and dose logging must work with no internet (TestFlight build 43: "we can't have a user missing a med
// because they didn't have internet"). The React-Query cache lives in memory only, so a cold start offline (a reminder
// tapped in airplane mode) had no pets, no routines and no logs: Today was empty and "Mark given" had nothing to log.
// Worse, without the logs every dose of the last 30 days would read as missed.
//
// HOW. withSnapshot(name, fetcher) runs the live read. On success the answer is stored (fire-and-forget) under
// `pawpi.offlineSnapshot.v1.<userId>.<name>`; on a CONNECTION failure (no network, our 15 s deadline) the stored answer
// is returned instead. Any other failure (4xx/5xx, a bad body) is thrown as before: a snapshot never hides a server
// answer. The keys are account data, removed by clearAccountStorage on sign-out; the user id in the key keeps two
// accounts on one phone apart. AsyncStorage only (no native code), so it behaves the same on iOS and Android.

import { isConnectionFailure } from "./offlineOutbox";

export const SNAPSHOT_PREFIX = "pawpi.offlineSnapshot.v1.";
// A snapshot bigger than this is not stored (AsyncStorage on Android has a ~2 MB per-entry window limit).
export const MAX_SNAPSHOT_CHARS = 1_500_000;

let deps = null;
function getDeps() {
  if (deps) return deps;
  /* eslint-disable global-require */
  deps = {
    storage: require("@react-native-async-storage/async-storage").default,
    currentUserId: () => {
      const auth = require("@/utils/auth/tokenCache").getCachedAuth();
      return auth?.user?.id != null ? String(auth.user.id) : null;
    },
  };
  /* eslint-enable global-require */
  return deps;
}

function keyFor(name) {
  let uid = null;
  try {
    uid = getDeps().currentUserId();
  } catch {
    uid = null;
  }
  return uid ? `${SNAPSHOT_PREFIX}${uid}.${name}` : null;
}

/** Store `value` as the snapshot `name` for the signed-in user. Never throws. */
export async function saveSnapshot(name, value) {
  const key = keyFor(name);
  if (!key || value === undefined) return false;
  try {
    const raw = JSON.stringify({ at: Date.now(), value });
    if (raw.length > MAX_SNAPSHOT_CHARS) return false;
    await getDeps().storage.setItem(key, raw);
    return true;
  } catch {
    return false;
  }
}

/** The stored snapshot `name` of the signed-in user, or undefined. Never throws. */
export async function readSnapshot(name) {
  const key = keyFor(name);
  if (!key) return undefined;
  try {
    const raw = await getDeps().storage.getItem(key);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw);
    return parsed && "value" in parsed ? parsed.value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Live read with an offline fallback (see the header).
 * @param {string} name   snapshot name, e.g. "pets" or "routines.6"
 * @param {() => Promise<any>} fetcher  the live read; its resolved value is what is stored
 */
export async function withSnapshot(name, fetcher) {
  let value;
  try {
    value = await fetcher();
  } catch (error) {
    if (!isConnectionFailure(error, {})) throw error;
    const stored = await readSnapshot(name);
    if (stored === undefined) throw error;
    return stored;
  }
  saveSnapshot(name, value).catch(() => {});
  return value;
}

// Test-only.
export function __setSnapshotDepsForTests(overrides = null) {
  deps = overrides ? { ...overrides } : null;
}
