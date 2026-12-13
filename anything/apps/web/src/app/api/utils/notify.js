import sql from "@/app/api/utils/sql";
import { withSavepoint } from "@/app/api/utils/requestContext";
import { pushForNotification } from "@/app/api/utils/push";
import { pushForOwnerNotification } from "@/app/api/utils/ownerNotifications";

// Fire-and-don't-block notification insert (ticket 2.26). Inserts a row via the
// app_notify() SECURITY DEFINER helper so the ACTOR can create a notification for a
// DIFFERENT recipient (the recipient-keyed RLS can't allow that directly).
//
// Rules baked in:
//   • NEVER throws — a failed notify must not fail the underlying action.
//   • NEVER notifies a user about their own action (recipient === actor → skip; the
//     DB helper also no-ops on recipient = actor as a backstop).
//   • A SYSTEM notification (actor == null) is allowed through — used for booking
//     lifecycle events the OWNER triggers on themselves (e.g. "you booked X"), which
//     would otherwise be swallowed by the recipient === actor self-notify no-op.
//   • BN2 remote-push hook: when app_notify actually created a bell row (returned a
//     non-null id — a self/disabled-category notify returns null and never pushes),
//     hand off to pushForNotification, which consults the channel catalog + the
//     recipient's prefs and rings the phone per rule. Best-effort, never throws.
// Uses the request-scoped `sql` (same module the route uses, so it runs in the
// withRequestContext identity).
export async function safeNotify({ recipient, actor, type, subjectRef, body }) {
  try {
    if (recipient == null || recipient === actor) return;
    const rows = await sql`
      SELECT app_notify(
        ${recipient}, ${actor ?? null}, ${type}, ${subjectRef ?? null}, ${body ?? null}
      ) AS id
    `;
    const notificationId = rows?.[0]?.id ?? null;
    // Only push when a bell row was really inserted. A null id means the DB gated it
    // (self-notify, or a disabled PUSH category) — nothing to ring.
    if (notificationId == null) return;
    await pushForNotification({ recipient, actor, type, subjectRef, body });
    // Notifications v2 (flag NOTIF_V2_ENABLED): pet-OWNER events (booking confirmed/declined/cancelled, adoption
    // decisions, walker accepted) reach the phone too, subject to the owner's category pref, quiet hours and daily
    // cap. A no-op (no query) while the flag is off or for any type that is not an owner push type.
    await pushForOwnerNotification({ recipient, type, subjectRef, body });
  } catch (error) {
    // Non-fatal: log and move on so the underlying action still succeeds.
    console.error("[safeNotify] non-fatal:", error?.message);
  }
}

// Same as safeNotify, but the app_notify INSERT runs in a SAVEPOINT. A failed insert (e.g. a notification type the DB CHECK does not know yet
// because a migration is not applied) is rolled back to the savepoint instead of aborting the REQUEST transaction, which would turn the
// caller's successful action into a blanket 500 at COMMIT. The push hooks run in a second savepoint: a failed query there keeps the bell row
// and the action. Use this for any notification that must never be able to fail its action.
// Returns the bell row id, or null when nothing was written (self-notify, gated, or the insert was refused).
export async function safeNotifyIsolated({ recipient, actor, type, subjectRef, body }) {
  try {
    if (recipient == null || recipient === actor) return null;
    let notificationId = null;
    try {
      await withSavepoint(async () => {
        const rows = await sql`
          SELECT app_notify(
            ${recipient}, ${actor ?? null}, ${type}, ${subjectRef ?? null}, ${body ?? null}
          ) AS id
        `;
        notificationId = rows?.[0]?.id ?? null;
      });
    } catch (e) {
      console.error("[safeNotifyIsolated] insert refused (non-fatal):", e?.message);
      return null;
    }
    if (notificationId == null) return null;
    try {
      await withSavepoint(async () => {
        await pushForNotification({ recipient, actor, type, subjectRef, body });
        await pushForOwnerNotification({ recipient, type, subjectRef, body });
      });
    } catch (e) {
      console.error("[safeNotifyIsolated] push failed (non-fatal):", e?.message);
    }
    return notificationId;
  } catch (error) {
    console.error("[safeNotifyIsolated] non-fatal:", error?.message);
    return null;
  }
}

// Compact JSON body for a BUSINESS (provider-facing, BN2 PR2) notification. Carries the
// dynamic values the business bell renders in the recipient's language (client @handle,
// service/pet/listing name). Any absent field stays null so the client falls back cleanly.
export function bizNotifyBody(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields ?? {})) out[k] = v ?? null;
  return JSON.stringify(out);
}

// Compact JSON body for a booking-lifecycle notification. Carries the dynamic values
// the mobile bell needs to render a localized title in the RECIPIENT's language
// (service + provider name, and the raw appointment date/time so the client formats it
// in-locale). Any null/unknown field is preserved as null so the client can fall back.
export function bookingNotifyBody({ service, provider, date, time, pet }) {
  const body = {
    service: service ?? null,
    provider: provider ?? null,
    date: date ?? null,
    time: time ?? null,
  };
  // Optional: the pet's name, so the owner's bell can offer to share that pet's record (only an offer).
  if (pet != null) body.pet = pet;
  return JSON.stringify(body);
}
