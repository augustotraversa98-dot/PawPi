// Confirm an email address before Quick add (voice) and AI document reading.
//
// Every paid feature already has per-person caps (utils/rateLimit.js). Throwaway accounts are the remaining way to farm
// them: a new account is a new allowance. A confirmed mailbox makes each extra account cost a real inbox.
//
// OFF until EMAIL_VERIFICATION_REQUIRED_SINCE is set (an ISO date, e.g. 2026-12-12), and it needs migration 0197.
// Accounts whose profile was created BEFORE that date are never asked (existing people keep working exactly as today);
// accounts created on or after it must confirm once. Google and Apple sign-ins count as confirmed: the provider already
// verified the address. So in practice only new email + password sign-ups see the code screen.
//
// The paid routes call refuseUnverifiedEmail() inside their short "prepare" transaction. It answers 403
// { code: "email_unverified" } with the header X-PawPi-Required: email-verification, which the app's fetch wrapper turns
// into the "Confirm your email" sheet. The sheet uses /api/account/email-verification/{send,confirm}.

import { createHash, randomInt } from "node:crypto";
import sql from "@/app/api/utils/sql";
import { withSavepoint } from "@/app/api/utils/requestContext";

export const CODE_TTL_MINUTES = 15;
export const REQUIRED_HEADER = "X-PawPi-Required";
export const REQUIRED_VALUE = "email-verification";
const OAUTH_PROVIDERS = ["google", "apple"];

/** The cut-off Date from EMAIL_VERIFICATION_REQUIRED_SINCE, or null when the requirement is off. */
export function verificationRequiredSince(env = process.env) {
  const raw = env.EMAIL_VERIFICATION_REQUIRED_SINCE;
  if (!raw || typeof raw !== "string") return null;
  const date = new Date(raw.trim());
  return Number.isNaN(date.getTime()) ? null : date;
}

/** A 6-digit code, uniformly random, as a string with leading zeros kept. */
export function newVerificationCode() {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

/** What is stored: sha256 of "<auth id>:<code>", so a code row is useless for any other account. */
export function hashVerificationCode(authUserId, code) {
  return createHash("sha256").update(`${authUserId}:${String(code).trim()}`).digest("hex");
}

export const codeExpiry = (now = Date.now()) => new Date(now + CODE_TTL_MINUTES * 60_000);

// Same probe as rateLimit.js: a route unit test mocks `sql` without a transaction, and must not get an extra query.
function inRequestTransaction() {
  try {
    return typeof sql.savepoint === "function";
  } catch {
    return false;
  }
}

/**
 * { email, verified, required } for this account. `verified` is true for a stamped address and for Google/Apple sign-ins;
 * `required` is whether THIS account must confirm before the paid features (the date gate above).
 */
export async function emailVerificationStatus(authUserId, { since = verificationRequiredSince() } = {}) {
  const rows = await sql`
    SELECT u.email,
           (u."emailVerified" IS NOT NULL) AS stamped,
           EXISTS (
             SELECT 1 FROM auth_accounts a
             WHERE a."userId" = u.id AND a.provider = ANY(${OAUTH_PROVIDERS})
           ) AS oauth,
           (SELECT p.created_at FROM user_profiles p WHERE p.auth_user_id = u.id LIMIT 1) AS profile_created
    FROM auth_users u
    WHERE u.id = ${authUserId}
  `;
  const row = rows?.[0];
  if (!row) return { email: null, verified: false, required: Boolean(since) };
  const verified = Boolean(row.stamped || row.oauth);
  const createdAt = row.profile_created ? new Date(row.profile_created) : null;
  // No profile yet means a brand-new account: it is on the new side of any cut-off.
  const isNew = since ? !createdAt || createdAt >= since : false;
  return { email: row.email ?? null, verified, required: Boolean(since) && isNew && !verified };
}

export function emailUnverifiedResponse() {
  return Response.json(
    {
      error: "Confirm your email to use this feature",
      code: "email_unverified",
      message_en: "Confirm your email to use this feature.",
      message_es: "Confirmá tu email para usar esta función.",
    },
    { status: 403, headers: { [REQUIRED_HEADER]: REQUIRED_VALUE } },
  );
}

/**
 * null when the caller may use a paid feature, or the 403 to return. Never blocks when the requirement is off, outside a
 * request transaction (route unit tests), or when the check itself fails before migration 0197 / on a DB hiccup: the paid
 * caps still hold in all those cases, so failing open here cannot run up costs.
 */
export async function refuseUnverifiedEmail(authUserId) {
  const since = verificationRequiredSince();
  if (!since || authUserId == null || !inRequestTransaction()) return null;
  try {
    // A savepoint, so a failing check (e.g. before 0197) cannot abort the request transaction.
    const status = await withSavepoint(() => emailVerificationStatus(authUserId, { since }));
    return status.required ? emailUnverifiedResponse() : null;
  } catch (error) {
    console.error("[emailVerification] check failed, allowing:", error?.message || error);
    return null;
  }
}
