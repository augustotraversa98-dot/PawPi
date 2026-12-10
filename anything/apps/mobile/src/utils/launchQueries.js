// The two reads the app makes at launch, defined ONCE so the EntryPoint (which decides where to
// route) and the screens that later need the same data share a single React Query cache entry
// instead of each fetching it:
//
//   ["pets"]               GET /api/pets       — EntryPoint routes on it; every tab reads it via
//                                                usePetProfile()/useCurrentPet()
//   ["providers","mine"]   GET /api/providers  — EntryPoint's business-account check (only needed
//                                                when the account has no pets); OwnerMenu et al.
//                                                read it via useMyProviders()
//
// Dependency-free on purpose (no hooks, no stores) so the EntryPoint can import it without pulling
// the hook modules into its graph. Both are scoped by the caller's session on the server (the
// Bearer token) and the cache is cleared on every identity change (utils/auth/store.js), so one
// user's entry can never be served to another.

import { carriesSessionExpiredCode, wasBearerSent } from "@/utils/auth/sessionHealth";
import { isConnectionFailure } from "@/utils/offlineOutbox";
import { readSnapshot, saveSnapshot } from "@/utils/offlineSnapshot";
import { noteAccessVersion, reconcileSharedPets } from "@/store/petAccessStore";

export const PETS_QUERY_KEY = ["pets"];
export const MY_PROVIDERS_QUERY_KEY = ["providers", "mine"];

// Freshness window for the pets list, shared by every ["pets"] observer AND the EntryPoint's launch
// read (which seeds this entry, so the tabs mounting right after it do not refetch). Creating a
// pet still invalidates ["pets"] to refetch immediately.
export const PETS_STALE_MS = 1000 * 45;

// The list URL. `include_shared=1` is the family-sharing opt-in (server PR3): own pets first, then pets the person holds an active
// grant on, each carrying is_shared / access_role / owner_display (and `access_version` on the response). Without it the server
// answers owned pets only (what builds 30-32 get). EVERY place that lists the person's pets must use this one URL.
export const PETS_LIST_URL = "/api/pets?include_shared=1";

// GET /api/pets?include_shared=1 → the person's pets: own (newest first), then shared with them. Throws an Error carrying `.status` on a non-OK
// response so the EntryPoint can tell an auth failure (401/403) from a transient one; `signal`
// lets it bound the launch read.
export async function fetchPets({ signal } = {}) {
  let response;
  try {
    response = await fetch(PETS_LIST_URL, signal ? { signal } : undefined);
  } catch (error) {
    // Offline (no network): the pets last read on this phone, so a cold start in airplane mode still opens on the dog
    // and Health > Today can show its reminders (utils/offlineSnapshot). Only a CONNECTION failure falls back: a server
    // answer (401, 5xx…) is handled below as before. The access bookkeeping is skipped: a stored list says nothing new.
    if (isConnectionFailure(error, {})) {
      const stored = await readSnapshot("pets");
      if (Array.isArray(stored)) return stored;
    }
    throw error;
  }
  if (!response.ok) {
    const error = new Error("Failed to fetch pets");
    error.status = response.status;
    // The server's session_expired code (only a 401 can carry it): lets the EntryPoint tell a dead
    // session from a bare 401 without a second request. The server stamps the code on EVERY 401, also
    // on a request that went out with no token, so it only counts when a token was actually sent.
    error.bearerSent = wasBearerSent(response);
    error.sessionExpired =
      response.status === 401 && error.bearerSent && (await carriesSessionExpiredCode(response));
    throw error;
  }
  const data = await response.json();
  // The server's fingerprint of this person's active grants. A change since the last read means their access moved (revoked / left /
  // expired / newly accepted): usePetProfile reacts to it by dropping pet-scoped caches (utils/petAccess). Absent on an old server.
  noteAccessVersion(data?.access_version);
  // A shared pet that was listed before and is gone now = this person lost access to it (revoked / left / expired): drop what belongs
  // to it, forget a selection that points at it and queue the friendly notice. Required lazily to keep the launch graph light.
  const lost = reconcileSharedPets(data.pets);
  // The in-memory comparison above only sees a loss that happens while the app is running. A dog removed while the app was
  // closed still has alarms armed on this phone: compare them with the list itself. Only when the server answered the
  // opt-in (access_version present), so the list is authoritative about shared dogs too.
  if (typeof data?.access_version === "string") {
    try {
      const { purgeUnlistedPetReminders } = require("@/utils/petReminderCleanup");
      purgeUnlistedPetReminders(data.pets).catch(() => {});
    } catch {
      // housekeeping only
    }
  }
  if (lost.length > 0) {
    try {
      const { handleAccessLost } = require("@/utils/petAccess");
      const { queryClient } = require("@/utils/queryClient");
      for (const pet of lost) handleAccessLost(queryClient, pet, { refetchPets: false });
    } catch {
      // housekeeping only: the list itself is still returned
    }
  }
  saveSnapshot("pets", data.pets).catch(() => {});
  return data.pets;
}

// GET /api/providers → the businesses the caller is ACTIVE STAFF of. Empty → [].
export async function fetchMyProviders({ signal } = {}) {
  const response = await fetch("/api/providers", signal ? { signal } : undefined);
  if (!response.ok) {
    throw new Error("Failed to fetch your providers");
  }
  const data = await response.json();
  return data.providers ?? [];
}
