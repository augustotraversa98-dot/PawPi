import sql from "@/app/api/utils/sql";
import { withTransaction, setCurrentUserId } from "@/app/api/utils/requestContext";
import { sendEmail } from "@/app/api/utils/email";
import { winbackPushBody, winbackEmail } from "../message";
import { secretEquals } from "@/app/api/utils/secretCompare";
import { isNotifV2Enabled, softV2 } from "@/app/api/utils/notifV2";
import { buildUnsubscribeUrl, unsubscribeFooter } from "@/app/api/utils/emailUnsubscribe";
import { pushForOwnerNotification } from "@/app/api/utils/ownerNotifications";

// POST /api/engagement/reengagement/run — the win-back SENDER (unit E12).
//
// MACHINE-TO-MACHINE (not user-authed): an external scheduler POSTs here (e.g. daily) with the shared
// secret. It finds LAPSED pets DUE for a win-back via app_reengagement_due (a SECURITY DEFINER
// cross-owner enumerator — no ring activity for N owner-tz days, not opted out, none sent within the cap
// window), each row carrying a REAL hook (a recently-active friend + birthday/adoption dates). For each
// it CLAIMS the send (an ON CONFLICT ... WHERE cap guard on reengagement_state → a concurrent/re-run is
// a no-op), then sends a warm push ('winback', localized client-side) + email (preferred). Never
// fabricates a hook — falls back to the pet's own memory.
//
// NOTIFICATIONS V2 (PR 3b): scheduled daily by .github/workflows/cron-jobs.yml and does NOTHING unless the server
// flag NOTIF_V2_ENABLED is on (secret check first, then the flag; no query when off). The in-app bell row is
// unchanged; a real PHONE push goes only to owners who opted in (`winback_push`, default OFF), and the email
// needs `winback_email` consent plus an unsubscribe link (PR 3a).
//
// WARM, never guilt. Escalation-free (at most one send per cap window). Degrades cleanly: no CRON_SECRET
// → disabled; schema not applied → clean 200 no-op; a per-pet failure is recorded, never aborts the run.

const UNDEFINED_TABLE = "42P01";
const UNDEFINED_FUNCTION = "42883";
const isMissingSchema = (e) => e?.code === UNDEFINED_TABLE || e?.code === UNDEFINED_FUNCTION;
const toDayStr = (v) =>
  v instanceof Date ? v.toISOString().slice(0, 10) : v == null ? null : String(v).slice(0, 10);

// Inline (not imported across the [id] route dir): the honest win-back hook picker + milestone math,
// same rule as pets/[id]/reengagement/logic + pets/[id]/weekly-digest/logic.upcomingMilestone.
function nextAnniversaryDays(eventDate, today) {
  if (!eventDate || !today) return null;
  const e = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(eventDate).slice(0, 10));
  const t = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(today).slice(0, 10));
  if (!e || !t) return null;
  const todayUtc = Date.UTC(+t[1], +t[2] - 1, +t[3]);
  let occ = Date.UTC(+t[1], +e[2] - 1, +e[3]);
  if (occ < todayUtc) occ = Date.UTC(+t[1] + 1, +e[2] - 1, +e[3]);
  return Math.round((occ - todayUtc) / 86400000);
}
function pickMilestone(birthday, adoptionDate, today, windowDays = 14) {
  const cands = [];
  const bd = nextAnniversaryDays(birthday, today);
  if (bd != null && bd <= windowDays) cands.push({ kind: "birthday", in_days: bd });
  const ad = nextAnniversaryDays(adoptionDate, today);
  if (ad != null && ad <= windowDays) cands.push({ kind: "gotcha", in_days: ad });
  if (!cands.length) return null;
  cands.sort((a, b) => a.in_days - b.in_days);
  return cands[0];
}
function pickHook({ milestone, friendName, petName }) {
  if (milestone) return { hook: "milestone", milestoneKind: milestone.kind, inDays: milestone.in_days, petName };
  if (friendName) return { hook: "friend", friendName, petName };
  return { hook: "memory", petName };
}

async function POST(request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return Response.json({ error: "scheduler not configured" }, { status: 503 });
  }
  if (!secretEquals(request.headers.get("x-cron-secret") ?? "", secret)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!isNotifV2Enabled()) {
    return Response.json({ skipped: "disabled" });
  }

  const body = await request.json().catch(() => ({}));
  const nowExpr = typeof body?.now === "string" && body.now ? body.now : null;
  const lapsedDays = Number.isInteger(body?.lapsed_days) ? body.lapsed_days : 7;
  const capDays = Number.isInteger(body?.cap_days) ? body.cap_days : 14;
  const limit = Number.isInteger(body?.limit) ? body.limit : 500;

  let due;
  try {
    due = nowExpr
      ? await sql`SELECT * FROM app_reengagement_due(${nowExpr}::timestamptz, ${lapsedDays}, ${capDays}, ${limit})`
      : await sql`SELECT * FROM app_reengagement_due(now(), ${lapsedDays}, ${capDays}, ${limit})`;
  } catch (e) {
    if (isMissingSchema(e)) {
      return Response.json({ processed: 0, note: "reengagement schema not applied" });
    }
    throw e;
  }

  let sent = 0;
  const skipped = [];
  const failed = [];

  for (const row of due) {
    const petId = row.pet_id;
    const ownerUserId = row.owner_user_id;
    const today = toDayStr(row.today); // owner-tz today, computed by the enumerator
    const milestone = pickMilestone(toDayStr(row.birthday), toDayStr(row.adoption_date), today, 14);
    const hook = pickHook({ milestone, friendName: row.friend_name, petName: row.pet_name });
    // Notifications v2: NO email without explicit consent (`winback_email`, absent = OFF; promotional, App Store
    // 4.5.4) AND a working unsubscribe link (no signing key => no email).
    const consent = row.email
      ? await softV2(async () => {
          const r = await sql`SELECT app_notification_pref_enabled(${ownerUserId}, 'winback_email') AS enabled`;
          return r?.[0]?.enabled === true;
        }, false)
      : false;
    const unsubscribeUrl = consent ? buildUnsubscribeUrl(ownerUserId, "winback_email") : null;
    const emailAllowed = consent && unsubscribeUrl !== null;
    const channel = row.email && emailAllowed ? "email+push" : "push";

    try {
      const claimed = await withTransaction(async () => {
        await setCurrentUserId(ownerUserId);
        // Claim the send with a cap guard (idempotent under concurrent/re-runs).
        const claim = await sql`
          INSERT INTO reengagement_state
            (pet_id, owner_user_id, lapsed_since, last_winback_sent, winback_channel, winback_count, updated_at)
          VALUES (${petId}, ${ownerUserId}, ${today}::date, now(), ${channel}, 1, now())
          ON CONFLICT (pet_id) DO UPDATE SET
            last_winback_sent = now(),
            winback_channel = ${channel},
            winback_count = reengagement_state.winback_count + 1,
            lapsed_since = COALESCE(reengagement_state.lapsed_since, ${today}::date),
            updated_at = now()
          WHERE reengagement_state.opted_out = false
            AND (reengagement_state.last_winback_sent IS NULL
                 OR reengagement_state.last_winback_sent < now() - make_interval(days => ${capDays}))
          RETURNING pet_id
        `;
        if (claim.length === 0) return false;

        // Warm in-app win-back push (system actor). Localized client-side by hook.
        await sql`
          SELECT app_notify(${ownerUserId}, NULL, 'winback', ${String(petId)},
            ${winbackPushBody({
              hook: hook.hook, petName: hook.petName, friendName: hook.friendName ?? null,
              milestoneKind: hook.milestoneKind ?? null, inDays: hook.inDays ?? null,
            })})
        `;
        return true;
      });

      if (!claimed) {
        skipped.push({ petId, reason: "capped or opted out" });
        continue;
      }

      // Phone push (opt-in only), outside the transaction: the bell row above is already committed.
      await pushForOwnerNotification({
        recipient: ownerUserId,
        type: "winback",
        subjectRef: String(petId),
        petName: hook.petName,
      });

      // Email preferred, outside the transaction (sendEmail never throws).
      if (row.email && emailAllowed) {
        // FF1: render in the recipient's stored locale ('en'|'es'); es-AR when null/absent
        // (pre-0107 the enumerator omits preferred_locale → undefined → the es fallback).
        const locale = row.preferred_locale === "en" ? "en" : "es";
        const { subject, text, html } = winbackEmail({
          locale,
          hook: hook.hook, petName: hook.petName, friendName: hook.friendName ?? null,
          milestoneKind: hook.milestoneKind ?? null, inDays: hook.inDays ?? null,
          unsubscribeUrl,
        });
        const result = await sendEmail({
          to: row.email,
          subject,
          text: text + unsubscribeFooter(locale, unsubscribeUrl),
          html,
          noReply: true,
          headers: {
            "List-Unsubscribe": `<${unsubscribeUrl}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
        });
        if (result?.sent) {
          await softV2(
            () => sql`SELECT app_log_notification_send(${ownerUserId}, 'winback', 'winback_email', 'email', ${String(petId)}, 'sent')`,
            null,
          );
        }
      }
      sent += 1;
    } catch (error) {
      failed.push({ petId, reason: error?.message ?? "error" });
    }
  }

  return Response.json({ processed: due.length, sent, skipped, failed });
}

export { POST };
