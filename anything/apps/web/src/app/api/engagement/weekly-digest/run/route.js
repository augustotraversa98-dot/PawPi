import sql from "@/app/api/utils/sql";
import { withTransaction, setCurrentUserId, withSavepoint } from "@/app/api/utils/requestContext";
import { sendEmail } from "@/app/api/utils/email";
import { digestPushBody, digestEmailForOwner } from "../message";
import { secretEquals } from "@/app/api/utils/secretCompare";
import { isNotifV2Enabled } from "@/app/api/utils/notifV2";
import { pushForOwnerNotification } from "@/app/api/utils/ownerNotifications";

// POST /api/engagement/weekly-digest/run — the "Rex's Week" weekly SENDER (unit E11).
//
// MACHINE-TO-MACHINE (not user-authed): an external scheduler POSTs here (e.g. hourly) with the shared
// secret. It finds every pet whose owner-tz local time is Sunday >= 18:00 and whose current owner-tz
// week has not yet been digested (app_weekly_digest_due, a SECURITY DEFINER cross-owner enumerator —
// the run connects as pawpi_app with NO user identity, so it can only see the due set through a
// DEFINER, exactly like app_due_subscriptions/0039). For each due pet it CLAIMS the week by inserting
// a weekly_digest_state row (UNIQUE(pet_id, week_start) → a concurrent/re-run is a no-op), then sends a
// push (an in-app 'weekly_digest' notification via app_notify). The EMAIL is grouped BY ACCOUNT: every
// pet digested in this run is collected per owner and ONE "tus mascotas" email goes out after the loop,
// with a section per pet — an owner with 4 dogs gets 1 email, not 4. (The bell/phone push stays per pet.)
//
// NOTIFICATIONS V2 (PR 3b): scheduled hourly by .github/workflows/cron-jobs.yml and does NOTHING unless the server
// flag NOTIF_V2_ENABLED is on (secret check first, then the flag; no query when off). The in-app bell row is
// unchanged; a real PHONE push additionally goes only to owners who opted in (`weekly_digest_push`, default OFF —
// App Store guideline 4.5.4) and who have not switched the digest's own push channel off.
//
// Idempotent (claim-then-send). Degrades cleanly: no CRON_SECRET → disabled; schema not applied
// (42P01/42883) → a clean 200 no-op; a per-pet failure is recorded, never aborts the run.

const UNDEFINED_TABLE = "42P01";
const UNDEFINED_FUNCTION = "42883";
const isMissingSchema = (e) => e?.code === UNDEFINED_TABLE || e?.code === UNDEFINED_FUNCTION;
const isMissingTable = (e) => e?.code === UNDEFINED_TABLE;
const toDayStr = (v) =>
  v instanceof Date ? v.toISOString().slice(0, 10) : v == null ? null : String(v).slice(0, 10);

// Duplicated (not imported across the [id] route dir) — the honest state classifier, same rule as
// pets/[id]/weekly-digest/logic.decideDigestState.
function decideState({ walks, ringDays, moments, hasStreak }) {
  const total = Number(walks) + Number(ringDays) + Number(moments);
  if (total === 0 && !hasStreak) return "empty";
  if (Number(ringDays) === 0 && Number(walks) <= 1 && Number(moments) === 0) return "quiet";
  return "rich";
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
  // `now` override + `limit` cap for deterministic testing; default now() and 500.
  const nowExpr = typeof body?.now === "string" && body.now ? body.now : null;
  const limit = Number.isInteger(body?.limit) ? body.limit : 500;

  // Cross-owner DEFINER enumeration of the due set. Missing schema → clean no-op.
  let due;
  try {
    due = nowExpr
      ? await sql`SELECT * FROM app_weekly_digest_due(${nowExpr}::timestamptz, ${limit})`
      : await sql`SELECT * FROM app_weekly_digest_due(now(), ${limit})`;
  } catch (e) {
    if (isMissingSchema(e)) {
      return Response.json({ processed: 0, note: "weekly digest schema not applied" });
    }
    throw e;
  }

  let sent = 0;
  let emails = 0;
  const skipped = [];
  const failed = [];
  // owner_user_id → { to, locale, pets[] }: one grouped email per account, flushed as soon as
  // every due pet for that owner in THIS run has been processed (see emailDueCount below), with
  // a final sweep after the loop as a safety net.
  const emailsByOwner = new Map();

  // Counted up front from the already-fetched due set, so each owner's email can go out the
  // moment their own last due pet is done, not only once the whole batch finishes. At p95 ≈ 9s
  // and climbing with the due count, a mid-run cut-off (platform timeout, a deploy) would
  // otherwise lose every owner's email that hadn't been flushed yet — even owners whose pets
  // were already fully processed earlier in the same loop.
  const emailDueCount = new Map();
  for (const row of due) {
    if (row.email_enabled === true && row.email) {
      emailDueCount.set(row.owner_user_id, (emailDueCount.get(row.owner_user_id) ?? 0) + 1);
    }
  }
  const emailSeenCount = new Map();

  async function flushOwnerEmail(ownerUserId) {
    const bucket = emailsByOwner.get(ownerUserId);
    if (!bucket || !bucket.pets.length) return;
    emailsByOwner.delete(ownerUserId);
    try {
      const { subject, text, html } = digestEmailForOwner({ locale: bucket.locale, pets: bucket.pets });
      await sendEmail({ to: bucket.to, subject, text, html, noReply: true });
      emails += 1;
    } catch (error) {
      failed.push({ ownerUserId, reason: error?.message ?? "error" });
    }
  }

  for (const row of due) {
    const petId = row.pet_id;
    const ownerUserId = row.owner_user_id;
    const tz = row.tz;
    const weekStart = toDayStr(row.week_start);
    const weekEnd = toDayStr(new Date(Date.UTC(
      +weekStart.slice(0, 4), +weekStart.slice(5, 7) - 1, +weekStart.slice(8, 10) + 7,
    )));
    const wantPush = row.push_enabled !== false;
    const wantEmail = row.email_enabled === true;
    const channels = [];
    if (wantPush) channels.push("push");
    if (wantEmail && row.email) channels.push("email");

    try {
      const outcome = await withTransaction(async () => {
        await setCurrentUserId(ownerUserId);

        // Claim the week FIRST — a concurrent run / re-run finds the row and skips (no double-send).
        const claim = await sql`
          INSERT INTO weekly_digest_state (pet_id, owner_user_id, week_start, channels)
          VALUES (${petId}, ${ownerUserId}, ${weekStart}::date, ${channels})
          ON CONFLICT (pet_id, week_start) DO NOTHING
          RETURNING id
        `;
        if (claim.length === 0) return { skip: "already sent" };

        // Compact REAL summary for the completed owner-tz week.
        const [walkRow] = await sql`
          SELECT count(*)::int AS n FROM health_walk_logs
          WHERE pet_id = ${petId} AND owner_user_id = ${ownerUserId}
            AND (start_time AT TIME ZONE ${tz})::date >= ${weekStart}::date
            AND (start_time AT TIME ZONE ${tz})::date <  ${weekEnd}::date
        `;
        const walks = walkRow.n;
        const [momentRow] = await sql`
          SELECT count(*)::int AS n FROM posts
          WHERE pet_id = ${petId} AND is_daily_update = true
            AND post_date >= ${weekStart}::date AND post_date < ${weekEnd}::date
        `;
        const moments = momentRow.n;

        let ringDays = 0;
        try {
          await withSavepoint(async () => {
            const [r] = await sql`
              SELECT count(*)::int AS n FROM pet_care_days
              WHERE pet_id = ${petId} AND ring_closed = true
                AND day >= ${weekStart}::date AND day < ${weekEnd}::date
            `;
            ringDays = r.n;
          });
        } catch (e) {
          if (!isMissingTable(e)) throw e;
        }

        let streakCurrent = 0;
        try {
          await withSavepoint(async () => {
            const [st] = await sql`SELECT current_count FROM pet_streaks WHERE pet_id = ${petId}`;
            if (st) streakCurrent = st.current_count || 0;
          });
        } catch (e) {
          if (!isMissingTable(e)) throw e;
        }

        const state = decideState({ walks, ringDays, moments, hasStreak: streakCurrent > 0 });

        // Push: an in-app 'weekly_digest' notification (system actor = null). Localized client-side.
        let notified = false;
        if (wantPush) {
          const [n] = await sql`
            SELECT app_notify(${ownerUserId}, NULL, 'weekly_digest', ${String(petId)},
              ${digestPushBody({ petName: row.pet_name, walks, ringDays, streak: streakCurrent, state, weekStart })}) AS id
          `;
          notified = n?.id != null;
        }

        return { state, walks, ringDays, moments, streak: streakCurrent, notified };
      });

      if (outcome?.skip) {
        skipped.push({ petId, reason: outcome.skip });
      } else {
        // Phone push (opt-in only), OUTSIDE the transaction: the bell row above is already committed.
        if (outcome.notified) {
          await pushForOwnerNotification({
            recipient: ownerUserId,
            type: "weekly_digest",
            subjectRef: String(petId),
            petName: row.pet_name,
          });
        }

        // Email is COLLECTED here and flushed once per owner (see flushOwnerEmail) — an owner
        // with 4 pets gets ONE "tus mascotas" email, not 4 (the bell/phone push above stays per pet).
        if (wantEmail && row.email) {
          const bucket = emailsByOwner.get(ownerUserId) ?? {
            // FF1: render in the recipient's stored locale ('en'|'es'); es-AR when null/absent
            // (pre-0107 the enumerator omits preferred_locale → undefined → the es fallback).
            to: row.email,
            locale: row.preferred_locale === "en" ? "en" : "es",
            pets: [],
          };
          bucket.pets.push({
            petName: row.pet_name,
            walks: outcome.walks,
            ringDays: outcome.ringDays,
            streak: outcome.streak,
            state: outcome.state,
          });
          emailsByOwner.set(ownerUserId, bucket);
        }
        sent += 1;
      }
    } catch (error) {
      failed.push({ petId, reason: error?.message ?? "error" });
    } finally {
      // Whether this pet was sent, skipped or failed, it is done — once every due pet of this
      // owner is done, their grouped email can go out now instead of waiting for the whole batch.
      if (emailDueCount.has(ownerUserId)) {
        const seen = (emailSeenCount.get(ownerUserId) ?? 0) + 1;
        emailSeenCount.set(ownerUserId, seen);
        if (seen >= emailDueCount.get(ownerUserId)) {
          await flushOwnerEmail(ownerUserId);
        }
      }
    }
  }

  // Safety net: flush any owner's email the per-row count above didn't catch (it never should,
  // but never lose an already-collected email over a bookkeeping edge case).
  for (const ownerUserId of [...emailsByOwner.keys()]) {
    await flushOwnerEmail(ownerUserId);
  }

  return Response.json({ processed: due.length, sent, emails, skipped, failed });
}

export { POST };
