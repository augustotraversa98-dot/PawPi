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
export async function recordSignInEvent(event, { query = sql } = {}) {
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
}
