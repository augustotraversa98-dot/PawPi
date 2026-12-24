// The admin audit log (0166): one row per admin action and per admin-host sign-in attempt.
//
// Writing is BEST-EFFORT on purpose. Migrations are applied by hand after merge, so for a while the function may not
// exist in production; moderation must keep working regardless (Apple Guideline 1.2: reports stay actionable). An admin
// action records its row inside the request transaction but within a SAVEPOINT, so a failed write rolls back only the
// savepoint (never the action) and is logged. A sign-in event is written on its own, outside any request.
//
// Metadata carries no personal data: only the keys app_admin_audit_record() accepts (ban, status_before, decision,
// with_note, provider_id, content_type, reason), scalar values only. Never an email, a name, a note's text or content.

import sql from './sql';
import { withSavepoint } from './requestContext';

export const AUDIT_ACTIONS = [
  'report_hide',
  'report_remove',
  'report_dismiss',
  'report_ban',
  'claim_approve',
  'claim_reject',
  'signin_success',
  'signin_failure',
  'signin_rate_limited',
  'signin_no_access',
];

const METADATA_KEYS = new Set(['ban', 'status_before', 'decision', 'with_note', 'provider_id', 'content_type', 'reason']);

// Keep the allowed keys with scalar values; drop everything else. The database enforces the same list.
export function cleanAuditMetadata(metadata) {
  const out = {};
  for (const [key, value] of Object.entries(metadata ?? {})) {
    if (!METADATA_KEYS.has(key)) continue;
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
      out[key] = typeof value === 'string' ? value.slice(0, 64) : value;
    }
  }
  return out;
}

// Same probe as rateLimit.js: porsager exposes `savepoint` only on a transaction handle.
function inRequestTransaction() {
  try {
    return typeof sql.savepoint === 'function';
  } catch {
    return false;
  }
}

/**
 * Record an admin action from inside an admin route (after app_is_admin() passed). The actor is the caller
 * (current_app_user_id(), set by withRequestContext). Never throws.
 */
export async function recordAdminAction(action, { targetType = null, targetId = null, metadata = {} } = {}) {
  // Route unit tests mock `sql` without a transaction: skip before issuing any query (it would consume a queued result).
  if (!inRequestTransaction()) return;
  try {
    // The metadata goes in as TEXT and is parsed by the cast: binding a JSON string straight to a jsonb parameter would
    // store a jsonb string scalar instead of the object (the double-encoding trap documented in jsonb.js).
    await withSavepoint(async () => {
      await sql`
        SELECT app_admin_audit_record(
          ${action}, ${targetType}, ${targetId}, (${JSON.stringify(cleanAuditMetadata(metadata))}::text)::jsonb, NULL
        )
      `;
    });
  } catch (error) {
    console.error(`[adminAudit] could not record ${action}:`, error?.message || error);
  }
}

// adminConsoleAuth event type → audit action.
const SIGNIN_ACTIONS = {
  signin_success: 'signin_success',
  signin_failure: 'signin_failure',
  signin_rate_limited: 'signin_rate_limited',
  no_access: 'signin_no_access',
};

/**
 * The onEvent hook for adminConsoleAuth: one row per admin-host sign-in attempt. The account (user_profiles.id) is
 * recorded when the password was right; a failure records no account at all. Never throws.
 */
// Admin sign-ins are rare, so even a handful of failed/rate-limited attempts in a few minutes is worth a human
// looking at it — unlike probeGuard's anonymous-API thresholds, which are sized for ordinary traffic noise.
// Counted per-instance on purpose (same reasoning as probeGuard): cheap, no DB write on the hot path, and a
// real burst still crosses the threshold on whichever instance handles it.
export const FAILURE_WINDOW_MS = 5 * 60 * 1000;
export const FAILURE_ALERT_THRESHOLD = 5;
export const FAILURE_ALERT_COOLDOWN_MS = 30 * 60 * 1000;

/** A tracker's state, separate from the module so each test (and each instance) gets its own. */
export function createFailureBurstTracker() {
  let timestamps = [];
  let lastAlertAt = 0;
  return {
    /** Record one failed/rate-limited attempt; returns the count to alert with, or null if no alert is due. */
    record(now = Date.now()) {
      timestamps.push(now);
      timestamps = timestamps.filter((ts) => ts > now - FAILURE_WINDOW_MS);
      if (timestamps.length < FAILURE_ALERT_THRESHOLD) return null;
      if (now - lastAlertAt < FAILURE_ALERT_COOLDOWN_MS) return null;
      lastAlertAt = now;
      return timestamps.length;
    },
  };
}

const defaultFailureTracker = createFailureBurstTracker();

// Email every platform admin. Best-effort, never throws, no account/sender detail beyond a count.
async function defaultNotifyAdmins(count) {
  try {
    const [{ sendEmail }] = await Promise.all([import('./email/index.js')]);
    const admins = await sql`SELECT email FROM app_admin_recipients()`;
    const text = [
      'PawPi saw several failed or rate-limited admin sign-in attempts in a short window.',
      '',
      `Count:    ${count} in the last ${Math.round(FAILURE_WINDOW_MS / 60000)} minutes`,
      '',
      'Nothing is needed if this stops. Check the admin audit log (signin_failure / signin_rate_limited rows) for which account was targeted.',
    ].join('\n');
    for (const admin of admins ?? []) {
      if (admin?.email) await sendEmail({ to: admin.email, subject: 'PawPi security: admin sign-in attempts spiking', text });
    }
  } catch (error) {
    console.error('[adminAudit] failure-burst alert failed:', error?.message || error);
  }
}

export async function recordSignInEvent(
  event,
  { query = sql, tracker = defaultFailureTracker, notifyAdmins = defaultNotifyAdmins } = {},
) {
  const action = SIGNIN_ACTIONS[event?.type];
  if (!action) return;
  const profileId = Number.isInteger(Number(event.profileId)) && event.profileId != null ? Number(event.profileId) : null;
  try {
    await query`
      SELECT app_admin_audit_record(
        ${action}, ${profileId == null ? null : 'account'}, ${profileId}, '{}'::jsonb, ${profileId}
      )
    `;
  } catch (error) {
    console.error(`[adminAudit] could not record ${action}:`, error?.message || error);
  }
  if (action === 'signin_failure' || action === 'signin_rate_limited') {
    const count = tracker.record();
    if (count != null) Promise.resolve(notifyAdmins(count)).catch(() => {});
  }
}
