// Offline outbox: a health save made with no connection is kept on the phone and sent when the phone is back online.
//
// WHY. In airplane mode (or a dead zone) every save failed with "Could not save", and what the owner typed was lost:
// a dose marked as given, a food/pee/poo/vomit/walk/weight log, a wellness check, a medication or vaccine edit, a vet
// note. TestFlight feedback 2026-12-08 (item 2.5): "it should take what I write/save and log it when internet is back".
//
// HOW. The global fetch wrapper (src/__create/fetch.ts) routes every write to an allow-listed route through here:
//   - Known offline (NetInfo via React-Query's onlineManager) -> the request is stored, not sent.
//   - Sent, but the connection failed (network error, or our 15 s deadline) -> stored.
// Either way the caller gets a 202 { queued: true } back, so its normal "Saved" path runs and nothing shows an error.
// The OfflineBanner says how many saves are waiting. When the phone is online again (NetInfo, app foreground, a
// periodic retry) the outbox replays the stored requests IN ORDER through the same wrapper (fresh bearer token), then
// refreshes every query so the screens show the synced data.
//
// NO DUPLICATES.
//   1. One sender: flushes are single-flight, and an item leaves the outbox as soon as the server answers it.
//   2. The server side: every queueable write carries `x-pawpi-replay-key` (one uuid per save, the SAME on the first
//      attempt and on every replay). The server claims the key in the same transaction as the write
//      (anything/apps/web/src/app/api/utils/offlineReplay.js), so a save whose first attempt DID land and only lost its
//      answer is answered "duplicate" on replay instead of being stored twice.
//
// SCOPE. JSON bodies only (a FormData photo upload cannot be stored and replayed) and only routes whose callers do not
// need the created row back (they just refresh their lists). Items are kept per signed-in user: another account on the
// same phone never sends them. A request the server refuses (4xx) is dropped (it would fail again forever); 401 / 408 /
// 429 / 5xx are retried later, up to MAX_ATTEMPTS.

import { useSyncExternalStore } from "react";
import { REPLAY_KEY_HEADER } from "./offlineReplayKey";

export { REPLAY_KEY_HEADER };

export const OUTBOX_STORAGE_KEY = "pawpi.offlineOutbox.v1";
export const MAX_ITEMS = 300;
export const MAX_ATTEMPTS = 8;
export const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const RETRY_INTERVAL_MS = 60 * 1000;

const MEDICAL_LOG_PATH = /^\/api\/health\/medical-care-logs$/;
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// Saves the owner makes in the Health section (and the caregiver walk log). Their callers only check `res.ok` and
// refresh lists, so a queued 202 is a complete answer for them. NOT here on purpose: routines (the app needs the new
// routine's id to arm its alarms), photo checks (multipart upload first), anything social/payments/bookings.
const QUEUEABLE_PATHS = [
  /^\/api\/health\/(food|poo|pee|vomit|walk|weight|wellness)-logs$/,
  /^\/api\/health\/(general-checks|medical-care-logs|medications|preventive-treatments|reminder-dismissals)$/,
  /^\/api\/pet-vaccinations$/,
  /^\/api\/vet-record\/notes$/,
];

/** "/api/x?y" for a relative or absolute first-party URL; null for anything else. */
export function apiPathOf(url) {
  if (typeof url !== "string") return null;
  const base = process.env.EXPO_PUBLIC_BASE_URL;
  let path = url;
  if (base && url.startsWith(base)) path = url.slice(base.length);
  if (!path.startsWith("/api/")) return null;
  return path;
}

/** Is this request a save the outbox may keep and replay? */
export function isQueueableWrite(url, init) {
  const method = String(init?.method || "GET").toUpperCase();
  if (!WRITE_METHODS.has(method)) return false;
  const body = init?.body;
  if (body != null && typeof body !== "string") return false; // FormData / Blob: cannot be stored
  const path = apiPathOf(url);
  if (!path) return false;
  const bare = path.split("?")[0];
  return QUEUEABLE_PATHS.some((re) => re.test(bare));
}

/**
 * Should a failed attempt be kept for later? Only a CONNECTION failure (the request may never have left the phone,
 * or its answer was lost — the replay key covers the second case). Never a cancel by the caller's own signal.
 */
export function isConnectionFailure(error, init) {
  if (init?.signal?.aborted) return false;
  if (!error) return false;
  if (error.name === "AbortError") return true; // our 15 s deadline (the caller passed no signal)
  if (error.name === "TypeError") return true; // "Network request failed" / "Failed to fetch"
  const msg = String(error.message || "");
  return /network|internet|offline|timed? ?out|connection/i.test(msg);
}

// ---------------------------------------------------------------------------------------------------------------
// State + persistence

let items = null; // null until loaded; then [{ id, userId, url, method, headers, body, createdAt, attempts }]
let loading = null;
let writeChain = Promise.resolve();
const listeners = new Set();
let deps = null;

function getDeps() {
  if (deps) return deps;
  /* eslint-disable global-require */
  const AsyncStorage = require("@react-native-async-storage/async-storage").default;
  deps = {
    storage: AsyncStorage,
    now: () => Date.now(),
    newKey: () => require("@/telemetry/uuid").uuidv4(),
    currentUserId: () => {
      const auth = require("@/utils/auth/tokenCache").getCachedAuth();
      return auth?.user?.id != null ? String(auth.user.id) : null;
    },
    isOnline: () => require("@tanstack/react-query").onlineManager.isOnline(),
    send: (url, init) => require("@/__create/fetch").replayFetch(url, init),
    onSynced: () => {
      const { queryClient } = require("@/utils/queryClient");
      return queryClient.invalidateQueries();
    },
  };
  /* eslint-enable global-require */
  return deps;
}

let version = 0;

function emit() {
  version += 1;
  for (const l of listeners) {
    try {
      l();
    } catch {
      // a listener must never break the outbox
    }
  }
}

async function ensureLoaded() {
  if (items) return items;
  if (!loading) {
    loading = (async () => {
      let loaded = [];
      try {
        const raw = await getDeps().storage.getItem(OUTBOX_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        if (Array.isArray(parsed)) loaded = parsed.filter((it) => it && it.id && it.url && it.method);
      } catch {
        loaded = [];
      }
      // Something may have been queued while storage was being read.
      items = items ? [...loaded, ...items] : loaded;
      loading = null;
      emit();
      return items;
    })();
  }
  return loading;
}

function persist() {
  const snapshot = JSON.stringify(items || []);
  writeChain = writeChain
    .then(() => getDeps().storage.setItem(OUTBOX_STORAGE_KEY, snapshot))
    .catch((e) => console.warn("[offlineOutbox] could not store the outbox", e?.message));
  return writeChain;
}

// ---------------------------------------------------------------------------------------------------------------
// Public API

/** A fresh replay key for one save. */
export function newReplayKey() {
  return getDeps().newKey();
}

/** Is the device known to be offline right now? (Unknown counts as online.) */
export function isKnownOffline() {
  try {
    return getDeps().isOnline() === false;
  } catch {
    return false;
  }
}

/** The signed-in user, or null — a save is only kept for a signed-in user. */
export function outboxUserId() {
  try {
    return getDeps().currentUserId();
  } catch {
    return null;
  }
}

// The identity of a save, to keep only ONE copy of a repeated tap while offline. Two saves are the same when they are
// the same request with the same body. A dose log (POST medical-care-logs) is the same dose when it names the same
// routine, item, scheduled time and status: a second "given" for the 01:12 dose replaces the first (newest wins, so
// a changed note is kept) instead of being stored twice. A follow-up NOTE is never merged: two notes are two notes.
function saveIdentity({ url, method, body }) {
  const m = String(method || "").toUpperCase();
  const path = apiPathOf(url) || url;
  if (m === "POST" && MEDICAL_LOG_PATH.test(String(path).split("?")[0]) && typeof body === "string") {
    try {
      const b = JSON.parse(body);
      if (b && b.status !== "follow_up" && b.routineId != null && b.givenAt) {
        return `dose|${b.petId}|${b.routineId}|${b.medicalCareItemId ?? ""}|${new Date(b.givenAt).getTime()}|${b.status}`;
      }
    } catch {
      // not JSON: fall through to the exact match
    }
  }
  return `${m}|${path}|${body ?? ""}`;
}

/**
 * Keep a save for later. Resolves once it is stored on the phone. A repeat of a save already waiting for the same
 * user (the owner tapped again while offline: TestFlight build 43 stored one dose three times) replaces it in place,
 * keeping its replay key, so the server gets it once.
 * @returns {Promise<string>} the replay key the save is kept under
 */
export async function enqueue({ url, method, headers, body, key, userId }) {
  await ensureLoaded();
  const contentType = headers?.["content-type"] ?? headers?.["Content-Type"];
  const identity = saveIdentity({ url, method, body });
  const same = items.find((it) => it.userId === String(userId) && saveIdentity(it) === identity);
  if (same) {
    same.body = body ?? null;
    same.headers = contentType ? { "Content-Type": contentType } : same.headers;
    emit();
    await persist();
    return same.id;
  }
  items.push({
    id: key,
    userId: String(userId),
    url,
    method: String(method).toUpperCase(),
    headers: contentType ? { "Content-Type": contentType } : {},
    body: body ?? null,
    createdAt: getDeps().now(),
    attempts: 0,
  });
  if (items.length > MAX_ITEMS) items.splice(0, items.length - MAX_ITEMS);
  emit();
  await persist();
  return key;
}

/** The answer a caller gets for a save that was kept for later. */
export function queuedResponse(key) {
  return new Response(JSON.stringify({ ok: true, queued: true, offline: true }), {
    status: 202,
    headers: { "content-type": "application/json", "x-pawpi-queued": "1", [REPLAY_KEY_HEADER]: key },
  });
}

/** Number of saves waiting for the signed-in user. */
export function pendingCount() {
  if (!items) return 0;
  const uid = outboxUserId();
  if (!uid) return 0;
  return items.filter((it) => it.userId === uid).length;
}

/**
 * The signed-in user's dose logs (POST /api/health/medical-care-logs) still waiting on the phone, shaped like the
 * server's rows so Health > Today can count them as done right away. Without this a dose marked offline came back as
 * "Vencido" (TestFlight build 43): Today only knew the server's logs, and the save had not reached the server yet.
 * Each row carries `pending: true` and `id: null` (it has no server id yet, so it cannot be edited or deleted).
 */
export function pendingMedicalLogs() {
  if (!items || items.length === 0) return [];
  const uid = outboxUserId();
  if (!uid) return [];
  const rows = [];
  for (const it of items) {
    if (it.userId !== uid || it.method !== "POST") continue;
    const path = apiPathOf(it.url);
    if (!path || !MEDICAL_LOG_PATH.test(path.split("?")[0])) continue;
    let body;
    try {
      body = typeof it.body === "string" ? JSON.parse(it.body) : null;
    } catch {
      body = null;
    }
    if (!body || body.petId == null || !body.givenAt) continue;
    rows.push({
      id: null,
      pending: true,
      pet_id: body.petId,
      routine_id: body.routineId ?? null,
      medical_care_item_id: body.medicalCareItemId ?? null,
      care_type: body.careType ?? null,
      name: body.name ?? null,
      dose: body.dose ?? null,
      given_at: body.givenAt,
      status: body.status ?? "given",
      notes: body.notes ?? null,
      reaction_or_issue: body.reactionOrIssue ?? null,
      created_at: new Date(it.createdAt || Date.now()).toISOString(),
    });
  }
  return rows;
}

let pendingMedicalCache = { version: -1, uid: null, rows: [] };
function pendingMedicalSnapshot() {
  const uid = outboxUserId();
  if (pendingMedicalCache.version !== version || pendingMedicalCache.uid !== uid) {
    pendingMedicalCache = { version, uid, rows: pendingMedicalLogs() };
  }
  return pendingMedicalCache.rows;
}
const NO_ROWS = [];

/** Reactive pendingMedicalLogs() (a stable array between outbox changes). */
export function usePendingMedicalLogs() {
  return useSyncExternalStore(subscribe, pendingMedicalSnapshot, () => NO_ROWS);
}

/** Does the signed-in user have saves waiting? Cheap; false until the outbox is loaded. */
export function hasPending() {
  return pendingCount() > 0;
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let flushing = null;
// After a flush stopped on a connection failure, try again soon (the phone usually needs a few seconds after the
// network flips back before requests go through) instead of only on the next 60 s tick, which iOS pauses in the
// background.
export const QUICK_RETRY_MS = [3000, 10000, 30000];
let quickRetryStep = 0;
let quickRetryTimer = null;

function scheduleQuickRetry() {
  if (quickRetryTimer || quickRetryStep >= QUICK_RETRY_MS.length) return;
  const delay = QUICK_RETRY_MS[quickRetryStep];
  quickRetryStep += 1;
  quickRetryTimer = setTimeout(() => {
    quickRetryTimer = null;
    flushOutbox().catch(() => {});
  }, delay);
}

function resetQuickRetry() {
  quickRetryStep = 0;
  if (quickRetryTimer) clearTimeout(quickRetryTimer);
  quickRetryTimer = null;
}

/**
 * Send every waiting save of the signed-in user, oldest first. Single-flight: a call while a flush runs joins it.
 * Stops at the first connection failure (the rest wait for the next try, still in order).
 * @returns {Promise<{ sent: number, dropped: number, remaining: number }>}
 */
export function flushOutbox() {
  if (flushing) return flushing;
  flushing = (async () => {
    let sent = 0;
    let dropped = 0;
    let stoppedOffline = false;
    try {
      await ensureLoaded();
      const d = getDeps();
      const uid = outboxUserId();

      // Expired items (any user) are dropped: a save weeks old is no longer what the owner meant to record.
      const now = d.now();
      const before = items.length;
      items = items.filter((it) => now - (it.createdAt || 0) <= MAX_AGE_MS);
      dropped += before - items.length;
      if (!uid) return { sent, dropped, remaining: items.length };

      for (const item of [...items]) {
        if (item.userId !== uid) continue;
        let response;
        try {
          response = await d.send(item.url, {
            method: item.method,
            headers: { ...item.headers, [REPLAY_KEY_HEADER]: item.id },
            body: item.body ?? undefined,
          });
        } catch (e) {
          // Still no connection: keep this and everything after it, in order.
          stoppedOffline = true;
          break;
        }
        const status = response?.status ?? 0;
        if (status >= 200 && status < 400) {
          items = items.filter((it) => it.id !== item.id);
          sent += 1;
          continue;
        }
        const retryable = status === 401 || status === 408 || status === 429 || status >= 500 || status === 0;
        if (retryable) {
          item.attempts = (item.attempts || 0) + 1;
          if (item.attempts >= MAX_ATTEMPTS) {
            items = items.filter((it) => it.id !== item.id);
            dropped += 1;
            console.warn("[offlineOutbox] gave up on a queued save", item.method, apiPathOf(item.url), status);
            continue;
          }
          break; // keep the order: try again later
        }
        // 4xx: the server refused it; it would be refused forever.
        items = items.filter((it) => it.id !== item.id);
        dropped += 1;
        console.warn("[offlineOutbox] server refused a queued save", item.method, apiPathOf(item.url), status);
      }
      return { sent, dropped, remaining: items.length };
    } finally {
      if (stoppedOffline) scheduleQuickRetry();
      else resetQuickRetry();
      if (items) {
        emit();
        await persist();
      }
      if (sent > 0) {
        try {
          await getDeps().onSynced();
        } catch {
          // refreshing is best effort
        }
      }
    }
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

let started = false;
let retryTimer = null;

/**
 * Send what is waiting now, if anything is (never throws, never waits). Called when the phone is clearly online again
 * (any first-party request answered) and when someone signs in: the saves made before a sign-out belong to that user
 * and must not wait for the next 60 s tick.
 */
export function kickOutbox() {
  if (!items || items.length === 0 || flushing) return;
  if (!outboxUserId()) return;
  if (!items.some((it) => it.userId === outboxUserId())) return;
  flushOutbox().catch(() => {});
}

/**
 * Idempotent. Call once from the root layout: replays on start, on reconnect, on app foreground, and every
 * RETRY_INTERVAL_MS while something is waiting.
 */
export function startOfflineOutbox() {
  if (started) return;
  started = true;
  const kick = () => {
    flushOutbox().catch(() => {});
  };
  try {
    // eslint-disable-next-line global-require
    const { onlineManager } = require("@tanstack/react-query");
    onlineManager.subscribe((online) => {
      if (online) kick();
    });
  } catch {
    // no React-Query: the timer still retries
  }
  try {
    // eslint-disable-next-line global-require
    const { AppState } = require("react-native");
    AppState.addEventListener("change", (status) => {
      if (status === "active") kick();
    });
  } catch {
    // ignore
  }
  try {
    // Signing in (again) is the moment the waiting saves of that person can be sent: a sign-out while offline used to
    // leave them waiting for the next 60 s tick, which iOS pauses in the background (TestFlight build 43).
    // eslint-disable-next-line global-require
    const { useAuthStore } = require("@/utils/auth/store");
    useAuthStore.subscribe((state, prev) => {
      const now = state?.auth?.user?.id ?? null;
      const before = prev?.auth?.user?.id ?? null;
      if (now != null && now !== before) setTimeout(kickOutbox, 0);
    });
  } catch {
    // no auth store (tests): the other triggers still send
  }
  retryTimer = setInterval(() => {
    if (items && items.length > 0) kick();
  }, RETRY_INTERVAL_MS);
  ensureLoaded()
    .then(kick)
    .catch(() => {});
}

/**
 * The fetch wrapper's entry point for an allow-listed write. `send(url, init)` performs the real request.
 * Returns the server's response, or a 202 queued response when the save was kept for later.
 */
export async function sendOrQueue(url, init, send) {
  const userId = outboxUserId();
  if (!userId) return send(url, init); // signed out: nothing to keep it for

  const key = newReplayKey();
  const headers = {};
  try {
    new Headers(init?.headers ?? {}).forEach((v, k) => {
      headers[k] = v;
    });
  } catch {
    Object.assign(headers, init?.headers || {});
  }
  headers[REPLAY_KEY_HEADER] = key;
  const sendInit = { ...init, headers };
  const record = { url, method: init?.method, headers, body: init?.body, key, userId };

  if (isKnownOffline()) {
    return queuedResponse(await enqueue(record));
  }
  try {
    return await send(url, sendInit);
  } catch (error) {
    if (!isConnectionFailure(error, init)) throw error;
    return queuedResponse(await enqueue(record));
  }
}

// Test-only.
export function __resetOutboxForTests(overrides = null) {
  items = null;
  loading = null;
  flushing = null;
  writeChain = Promise.resolve();
  listeners.clear();
  if (retryTimer) clearInterval(retryTimer);
  retryTimer = null;
  started = false;
  resetQuickRetry();
  pendingMedicalCache = { version: -1, uid: null, rows: [] };
  version = 0;
  deps = overrides ? { ...overrides } : null;
}

/** Reactive count of the signed-in user's saves waiting to sync (for the OfflineBanner). */
export function useOutboxPendingCount() {
  return useSyncExternalStore(subscribe, pendingCount, () => 0);
}
