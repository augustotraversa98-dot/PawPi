import sql from "@/app/api/utils/sql";
import { withSavepoint } from "@/app/api/utils/requestContext";
import { safeNotifyIsolated } from "@/app/api/utils/notify";

// Tell the people who reported something what the moderators decided (0207).
//
// A moderator acts on one report in the console, but the action can close several: "Remove content" closes every
// open report on that content, and dismissing a post the community auto-hid dismisses its other "not a pet" reports
// (0185). So the route reads the open reports on the same content BEFORE acting (openReportIdsFor), acts, then stamps
// the moderator's comment on the ones that are now closed and notifies each reporter (notifyReportersOfOutcome).
//
// The notification is a SYSTEM one (actor null): the reporter never learns which moderator decided, and a moderator
// who reported something themselves still gets the outcome (useful when testing). Its body is compact JSON
//   { report_id, outcome: 'actioned'|'dismissed', target_type, target_id, reason, preset, note }
// `preset` is one of the one-tap answers below (the app and the push render it in the reporter's language); `note` is
// the moderator's optional free text, shown as written.
// which the app renders in the reporter's language; the phone push copy is ownerNotifications.js (report_resolved).
//
// Contract: NEVER throws and never fails the moderation action. Each DB call runs in a savepoint when a request
// transaction is open; before 0207 is applied the helpers are absent (42883) and nothing is sent.

export const RESOLUTION_NOTE_MAX = 1000;

// The predefined answers a moderator picks with one tap (Meta-style). Keep in step with the CHECK in 0207, the console
// (moderation/ModerationConsole.jsx), the push copy (ownerNotifications.js) and the app (reportNotif.preset.*).
export const REMOVE_PRESETS = ["removed_not_a_pet", "removed_against_rules", "removed_spam", "removed_repeat"];
export const KEEP_PRESETS = ["kept_pet_visible", "kept_within_rules", "kept_watching"];

/** The preset if it fits the action ('remove'/'hide' → removed_*, 'dismiss' → kept_*), else null. Pure. */
export function cleanResolutionPreset(value, action) {
  if (typeof value !== "string") return null;
  const list = action === "dismiss" ? KEEP_PRESETS : REMOVE_PRESETS;
  return list.includes(value) ? value : null;
}

/** The moderator's comment, trimmed and capped, or null when empty / not a string. Pure. */
export function cleanResolutionNote(value) {
  if (typeof value !== "string") return null;
  const note = value.trim();
  if (!note) return null;
  return note.length > RESOLUTION_NOTE_MAX ? note.slice(0, RESOLUTION_NOTE_MAX) : note;
}

function inRequestTransaction() {
  try {
    return typeof sql.savepoint === "function";
  } catch {
    return false;
  }
}

function protectedRun(fn) {
  return inRequestTransaction() ? withSavepoint(fn) : fn();
}

/** The ids of the OPEN reports on the same content as `reportId` (always including `reportId`). Never throws. */
export async function openReportIdsFor(reportId) {
  const ids = new Set([reportId]);
  try {
    const rows = await protectedRun(() => sql`SELECT * FROM app_admin_open_report_ids(${reportId}) AS id`);
    for (const r of rows ?? []) {
      const id = Number(r?.id ?? r?.app_admin_open_report_ids);
      if (Number.isInteger(id)) ids.add(id);
    }
  } catch (e) {
    if (e?.code !== "42883") console.error("[openReportIdsFor] non-fatal:", e?.message);
  }
  return [...ids];
}

/** The notification body for one closed report. Pure. */
export function reportOutcomeBody(row, note) {
  return JSON.stringify({
    report_id: row.report_id ?? null,
    outcome: row.status === "actioned" ? "actioned" : "dismissed",
    target_type: row.target_type ?? null,
    target_id: row.target_id ?? null,
    reason: row.reason ?? null,
    preset: row.resolution_preset ?? null,
    note: note ?? null,
  });
}

/** Who wrote the reported content (read BEFORE acting). null when unknown or before 0207. Never throws. */
export async function reportTargetAuthor(reportId) {
  try {
    const rows = await protectedRun(() => sql`SELECT app_admin_report_target_author(${reportId}) AS author_id`);
    const id = rows?.[0]?.author_id;
    return id == null ? null : Number(id);
  } catch (e) {
    if (e?.code !== "42883") console.error("[reportTargetAuthor] non-fatal:", e?.message);
    return null;
  }
}

// One-tap answers that also make sense to the AUTHOR of removed content (removed_repeat speaks about the account to
// the reporter, so the author gets the plain Community Guidelines line instead).
const AUTHOR_PRESETS = new Set(["removed_not_a_pet", "removed_against_rules", "removed_spam"]);

/** The 'content_removed' body for the author. Never names the reporter or the moderator. Pure. */
export function contentRemovedBody(row, { preset = null, banned = false } = {}) {
  return JSON.stringify({
    target_type: row?.target_type ?? null,
    target_id: row?.target_id ?? null,
    reason: row?.reason ?? null,
    preset: AUTHOR_PRESETS.has(preset) ? preset : null,
    banned: banned === true,
  });
}

/**
 * Tell the author their content was removed (action remove/hide). Never says who reported it: the notification is a
 * SYSTEM one and carries only what was removed and why. Returns the bell row id or null. Never throws.
 */
export async function notifyAuthorOfRemoval({ authorId, row, preset = null, banned = false }) {
  try {
    if (authorId == null || !row || row.status !== "actioned") return null;
    return await safeNotifyIsolated({
      recipient: authorId,
      actor: null,
      type: "content_removed",
      subjectRef: row.target_id != null ? String(row.target_id) : null,
      body: contentRemovedBody(row, { preset, banned }),
    });
  } catch (e) {
    console.error("[notifyAuthorOfRemoval] non-fatal:", e?.message);
    return null;
  }
}

/**
 * Stamp the answer on the reports that are now closed and notify each reporter, and (for a removal) the author.
 * Returns how many reporters were notified. Never throws.
 */
export async function notifyReportersOfOutcome({ reportIds, preset = null, note = null, authorId = null, banned = false }) {
  try {
    if (!Array.isArray(reportIds) || reportIds.length === 0) return 0;
    let rows = [];
    try {
      rows = await protectedRun(
        () => sql`SELECT * FROM app_admin_record_report_outcome(${reportIds}::integer[], ${preset}, ${note})`,
      );
    } catch (e) {
      if (e?.code !== "42883") console.error("[notifyReportersOfOutcome] record failed (non-fatal):", e?.message);
      return 0;
    }
    let notified = 0;
    for (const row of rows ?? []) {
      if (row?.reporter_user_id == null || (row.status !== "actioned" && row.status !== "dismissed")) continue;
      const id = await safeNotifyIsolated({
        recipient: row.reporter_user_id,
        actor: null, // system: the reporter never learns which moderator decided
        type: "report_resolved",
        subjectRef: row.report_id != null ? String(row.report_id) : null,
        body: reportOutcomeBody(row, note),
      });
      if (id != null) notified += 1;
    }
    // The author of removed content hears it once (not once per report on it).
    const removed = (rows ?? []).find((r) => r?.status === "actioned");
    if (removed) await notifyAuthorOfRemoval({ authorId, row: removed, preset, banned });
    return notified;
  } catch (e) {
    console.error("[notifyReportersOfOutcome] non-fatal:", e?.message);
    return 0;
  }
}

/**
 * Add the outcome (resolution_preset / resolution_note / resolved_at) and the reported author's history
 * (author_history: { reported_items, reports_total, removed_items, last_removed_at }) to the console's report rows
 * (0207). Rows are returned unchanged on any trouble.
 */
export async function withResolutions(reports) {
  if (!Array.isArray(reports) || reports.length === 0) return reports ?? [];
  return withAuthorHistory(await withOutcomes(reports));
}

async function withAuthorHistory(reports) {
  const authorIds = [...new Set(reports.map((r) => r?.author_id).filter((id) => id != null).map(Number))];
  if (authorIds.length === 0) return reports;
  try {
    const rows = await protectedRun(() => sql`SELECT * FROM app_admin_author_report_history(${authorIds}::integer[])`);
    const byAuthor = new Map(
      (rows ?? []).map((r) => [
        Number(r.author_id),
        {
          reported_items: Number(r.reported_items) || 0,
          reports_total: Number(r.reports_total) || 0,
          removed_items: Number(r.removed_items) || 0,
          last_removed_at: r.last_removed_at ?? null,
        },
      ]),
    );
    return reports.map((r) => {
      const h = r?.author_id != null ? byAuthor.get(Number(r.author_id)) : null;
      return h ? { ...r, author_history: h } : r;
    });
  } catch (e) {
    if (e?.code !== "42883") console.error("[withAuthorHistory] non-fatal:", e?.message);
    return reports;
  }
}

async function withOutcomes(reports) {
  const ids = reports.filter((r) => r?.status && r.status !== "open").map((r) => r.id).filter((id) => id != null);
  if (ids.length === 0) return reports;
  try {
    const rows = await protectedRun(() => sql`SELECT * FROM app_admin_report_resolutions(${ids}::integer[])`);
    const byId = new Map((rows ?? []).map((r) => [Number(r.report_id), r]));
    return reports.map((r) => {
      const res = byId.get(Number(r.id));
      return res
        ? {
            ...r,
            resolution_preset: res.resolution_preset ?? null,
            resolution_note: res.resolution_note ?? null,
            resolved_at: res.resolved_at ?? null,
          }
        : r;
    });
  } catch (e) {
    if (e?.code !== "42883") console.error("[withResolutions] non-fatal:", e?.message);
    return reports;
  }
}
