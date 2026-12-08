// Offline-save replay guard: "a save queued offline is applied ONCE, however many times it reaches the server".
//
// WHY. The mobile app keeps a health save the owner made with no connection (airplane mode, a dead zone) in an on-device
// outbox and sends it again when the phone is back online (anything/apps/mobile/src/utils/offlineOutbox.js). The outbox
// itself never sends one item twice, but one case it cannot see: the FIRST attempt reached us and was saved, and only the
// answer was lost on the way back (signal dropped mid-request, the 15 s client deadline). The outbox then replays it and,
// without this guard, the dose / log / note would be stored twice.
//
// HOW. Every queueable write carries `x-pawpi-replay-key: <uuid>` (the same key on the first attempt and on every replay).
// Inside the request transaction, BEFORE the handler runs, we claim that key for the caller in request_idempotency_keys
// (migration 0138, scope 'offline_replay'):
//   - claimed            -> run the handler. A response >= 400 releases the claim again (the save did NOT happen, so a
//                           later replay must be allowed to run). A thrown handler rolls the whole transaction back,
//                           claim included.
//   - already claimed    -> the save already happened: answer 200 { ok, duplicate } and run nothing.
// The claim commits in the same transaction as the handler's write, so "saved" and "key remembered" cannot disagree.
// Two simultaneous requests with one key serialise on the primary key: the second waits for the first COMMIT.
//
// Fails OPEN: no header, an invalid key, no identity in scope, or 0138 not applied yet -> the request runs exactly as
// before (no dedupe). Never breaks a request: every statement runs in a savepoint.

import sql from "./sql";
import { withSavepoint } from "./requestContext";
import { parseIdempotencyKey } from "./petCreateGuard";

export const REPLAY_KEY_HEADER = "x-pawpi-replay-key";
export const REPLAY_SCOPE = "offline_replay";
/** Keys older than this are swept (the app gives up on a queued save long before). */
export const REPLAY_KEY_RETENTION_DAYS = 45;

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** The replay key on a write request, or null (absent, invalid, or not a write). */
export function readReplayKey(request) {
  const method = String(request?.method || "GET").toUpperCase();
  if (!WRITE_METHODS.has(method)) return null;
  const raw = request?.headers?.get?.(REPLAY_KEY_HEADER);
  const parsed = parseIdempotencyKey(raw);
  return parsed.key || null;
}

/**
 * Claim `key` for the caller. @returns {Promise<'claimed'|'duplicate'|null>} null = no dedupe possible (no identity,
 * table missing, any error) — the caller runs the handler as usual.
 */
export async function claimReplayKey(key) {
  if (!key) return null;
  try {
    return await withSavepoint(async () => {
      const rows = await sql`
        WITH me AS (SELECT current_app_user_id() AS id),
        ins AS (
          INSERT INTO request_idempotency_keys (owner_user_id, scope, idem_key)
          SELECT id, ${REPLAY_SCOPE}, ${key} FROM me WHERE id IS NOT NULL
          ON CONFLICT (owner_user_id, scope, idem_key) DO NOTHING
          RETURNING 1
        )
        SELECT (SELECT id FROM me) AS me, (SELECT count(*)::int FROM ins) AS inserted
      `;
      const row = rows?.[0];
      if (!row || row.me == null) return null;
      return Number(row.inserted) > 0 ? "claimed" : "duplicate";
    });
  } catch (e) {
    if (e?.code !== "42P01") console.warn("[offlineReplay] claim skipped:", e?.message);
    return null;
  }
}

/** Undo a claim whose request did not save anything. Best effort. */
export async function releaseReplayKey(key) {
  try {
    await withSavepoint(async () => {
      await sql`
        DELETE FROM request_idempotency_keys
        WHERE owner_user_id = current_app_user_id() AND scope = ${REPLAY_SCOPE} AND idem_key = ${key}
      `;
    });
  } catch (e) {
    console.warn("[offlineReplay] release failed:", e?.message);
  }
}

/** Occasionally drop this caller's old replay keys so the table stays small. Best effort. */
async function sweepOldKeys() {
  try {
    await withSavepoint(async () => {
      await sql`
        DELETE FROM request_idempotency_keys
        WHERE owner_user_id = current_app_user_id() AND scope = ${REPLAY_SCOPE}
          AND created_at < now() - make_interval(days => ${REPLAY_KEY_RETENTION_DAYS})
      `;
    });
  } catch {
    // never matters for the request
  }
}

/**
 * Run `runHandler` under the replay guard. Requests without a replay key go straight through.
 * @param {Request} request
 * @param {() => Promise<Response>} runHandler
 * @param {{ random?: () => number }} [opts] test seam for the sweep sampling
 */
export async function runWithReplayGuard(request, runHandler, opts = {}) {
  const key = readReplayKey(request);
  if (!key) return runHandler();

  const claim = await claimReplayKey(key);
  if (claim === "duplicate") {
    return Response.json(
      { ok: true, duplicate: true },
      { status: 200, headers: { "x-pawpi-replay": "duplicate" } },
    );
  }

  const response = await runHandler();
  if (claim === "claimed") {
    if (!response || typeof response.status !== "number" || response.status >= 400) {
      await releaseReplayKey(key);
    } else if ((opts.random || Math.random)() < 0.05) {
      await sweepOldKeys();
    }
  }
  return response;
}
