// Reminder resolution — pure logic for "is this scheduled instance already done?"
//
// The Today screen surfaces past-due ("Overdue") instances for the PERSISTENT
// reminder types and must hide any that are already resolved — either logged in a
// DB source, or skipped/dismissed. This module is pure (no React, no fetch) so the
// matching rules can be unit-tested directly; the hook layer feeds it the rows it
// fetched. It mirrors how wellnessLog.js keeps its routing/validation pure.
//
// Resolution sources per type (see supabase/SCHEMA_NOTES.md + ARCHITECTURE.md):
//   - wellness check (non-weight) → health_wellness_logs, matched EXACTLY on
//     routine_id + values_json.scheduledDate + WHICH check. "Which check" is the log's check_type for every
//     built-in type (a routine holds each built-in type at most once; the form refuses a duplicate), and the
//     wellness_check_item_index only for custom checks (and old logs with no check_type). The index alone shifted
//     when a check was removed: with [Coat, Teeth], removing Coat made Teeth index 0, so every Teeth log (index 1)
//     stopped matching and each past Teeth check came back as a missed "Ayer" card, while Coat's old logs
//     (index 0) marked Teeth done on days nobody checked its teeth.
//   - wellness "weight" sub-type → health_weight_logs has NO routine/item/date
//     linkage (known gap). Heuristic: a weight log dated ON OR AFTER the instance's
//     scheduledDate satisfies it. A log dated BEFORE does NOT (so yesterday's weigh-in
//     never suppresses today's check). Limitation: with multiple weight checks in one
//     window a single weigh-in clears every earlier one. Linkage columns deferred.
//   - photo check → health_photo_checks, same date heuristic per body_area (no linkage).
//   - medical care → health_medical_care_logs, matched on routine_id +
//     medical_care_item_id + given_at EQUALLING the instance's scheduledAt timestamp.
//     The log flow writes givenAt = the acted instance's scheduledAt
//     (buildMedicalCareLogPayload), so the timestamp IS the instance identity. Exact
//     match per instance — never per day: a morning "given" log must not resolve the
//     same item's evening dose (day-level matching hid every later same-day instance,
//     the bug behind "overdue never appears"). No blanket same-day fallback, deliberately.
//     ONE narrow exception for PAST days, by COUNT (resolveMedicalBySpareLogs): a dose log of that item whose time
//     matches NO instance of that day (the time was edited afterwards, or the dose was logged by hand at another
//     time) covers one still-open instance of the SAME local day, earliest first. One log never covers two
//     instances, so a morning dose still cannot hide the evening one. Today is left exact (a dose moved to later
//     today still shows when its new time passes; the owner decides). Without it, editing a daily med's time from
//     20:00 to 01:12 turned yesterday's dose (logged at 20:00) into a phantom "Ayer 01:12" overdue card
//     (TestFlight build 43).
//   - vet appointment → resolution is the appointment's status, already filtered out
//     upstream by useVetAppointmentReminders (it only returns scheduled/missed). Not
//     reconciled here.

import { toDateStr } from "./wellnessLog";
import {
  generateOverdueInstances,
  isRoutineDeleted,
} from "./reminderGenerator";

// Reminder types whose overdue instances persist across days / survive restart.
export const PERSISTENT_TYPES = new Set([
  "wellness_check",
  "medical_care",
  "photo_check",
  "vet_appointment",
]);

// Stable identity for a scheduled instance. The generator ids are already
// deterministic per (routine, item, date), so they double as the dismissal key.
export function instanceKey(reminder) {
  return reminder?.id ?? null;
}

// THE classification boundary for Today's sections: an instance whose scheduled
// time has been reached (scheduledAt <= now) is overdue; a strictly-future one is
// upcoming/"due soon". Every section derivation — Overdue selection below, the
// Due Soon / Next Up sectioning in reminderSections.js — goes through this one
// predicate, so an instance can never sit on both sides of the boundary.
export function isPastDue(reminder, now = new Date()) {
  const t = new Date(
    reminder?.scheduledAt ?? reminder?.nextTriggerAt,
  ).getTime();
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  return !Number.isNaN(t) && !Number.isNaN(nowMs) && t <= nowMs;
}

// Build the lookup index from fetched DB rows. Snake_case fields come straight from
// the API (SELECT *). Dates are reduced to local YYYY-MM-DD via toDateStr so they
// compare lexicographically.
export function buildResolutionIndex({
  wellnessLogs = [],
  weightLogs = [],
  medicalLogs = [],
  photoChecks = [],
} = {}) {
  const wellnessKeys = new Set();
  for (const log of wellnessLogs) {
    const scheduledDate = log?.values_json?.scheduledDate;
    if (log?.routine_id == null || !scheduledDate) continue;
    if (isBuiltInWellnessType(log.check_type)) {
      wellnessKeys.add(wellnessTypeKey(log.routine_id, log.check_type, scheduledDate));
    } else if (log?.wellness_check_item_index != null) {
      // A custom check, or an old log with no check_type: by position.
      const kind = log.check_type ? "custom" : "any";
      wellnessKeys.add(`${log.routine_id}:${kind}:${log.wellness_check_item_index}:${scheduledDate}`);
    }
  }

  let maxWeightDate = null;
  for (const log of weightLogs) {
    const d = toDateStr(log?.logged_at);
    if (d && (maxWeightDate == null || d > maxWeightDate)) maxWeightDate = d;
  }

  const maxPhotoDateByArea = new Map();
  for (const pc of photoChecks) {
    const d = toDateStr(pc?.created_at);
    if (!d || !pc?.body_area) continue;
    const cur = maxPhotoDateByArea.get(pc.body_area);
    if (cur == null || d > cur) maxPhotoDateByArea.set(pc.body_area, d);
  }

  // Keyed on the exact given_at timestamp (epoch ms, so "+00:00" vs "Z" ISO
  // variants compare equal) — one log resolves exactly one scheduled instance.
  const medicalKeys = new Set();
  for (const log of medicalLogs) {
    const t = new Date(log?.given_at ?? NaN).getTime();
    if (
      log?.routine_id == null ||
      log?.medical_care_item_id == null ||
      Number.isNaN(t)
    ) {
      continue;
    }
    medicalKeys.add(`${log.routine_id}:${log.medical_care_item_id}:${t}`);
  }

  // Dose logs (a follow-up note is not a dose) per routine + item + LOCAL day, as distinct epoch-ms times, for the
  // count-based same-day match in resolveMedicalBySpareLogs.
  const medicalDoseTimesByDay = new Map();
  for (const log of medicalLogs) {
    const t = new Date(log?.given_at ?? NaN).getTime();
    if (log?.routine_id == null || log?.medical_care_item_id == null || Number.isNaN(t)) continue;
    if (!MEDICAL_DOSE_STATUSES.has(log?.status)) continue;
    const key = medicalDayKey(log.routine_id, log.medical_care_item_id, toDateStr(log.given_at));
    if (!medicalDoseTimesByDay.has(key)) medicalDoseTimesByDay.set(key, new Set());
    medicalDoseTimesByDay.get(key).add(t);
  }

  return { wellnessKeys, maxWeightDate, maxPhotoDateByArea, medicalKeys, medicalDoseTimesByDay };
}

// Statuses that record the dose itself (given, done, skipped on purpose, given with an issue). A follow-up note is
// written against a dose that already has its own log, so it never counts as another dose.
const MEDICAL_DOSE_STATUSES = new Set(["given", "completed", "skipped", "issue_reported"]);

// A built-in wellness check type identifies its check within a routine; "custom" (several allowed) does not.
function isBuiltInWellnessType(checkType) {
  return typeof checkType === "string" && checkType !== "" && checkType !== "custom";
}

function wellnessTypeKey(routineId, checkType, day) {
  return `${routineId}:type:${checkType}:${day}`;
}

function medicalDayKey(routineId, itemId, day) {
  return `${routineId}:${itemId}:${day}`;
}

function instanceTime(reminder) {
  return new Date(reminder?.scheduledAt ?? reminder?.nextTriggerAt).getTime();
}

/**
 * Count-based same-day match for medical care (see the header). `open` = medical instances not resolved by an exact
 * match; `all` = every generated instance (open or not) so a log that exactly matches ANY instance is never spare.
 * @returns {Set<string>} ids of the open instances a spare same-day dose log covers
 */
export function resolveMedicalBySpareLogs({ open = [], all = [], index, now = new Date() }) {
  const covered = new Set();
  const today = toDateStr(now instanceof Date ? now : new Date(now));
  const byDay = index?.medicalDoseTimesByDay;
  if (!byDay || byDay.size === 0 || open.length === 0) return covered;

  const instanceTimesByDay = new Map();
  for (const r of all) {
    if (r?.type !== "medical_care") continue;
    const t = instanceTime(r);
    if (Number.isNaN(t)) continue;
    const key = medicalDayKey(r.routineId, r.medicalCareItemId, toDateStr(r.scheduledAt ?? r.nextTriggerAt));
    if (!instanceTimesByDay.has(key)) instanceTimesByDay.set(key, new Set());
    instanceTimesByDay.get(key).add(t);
  }

  const openByDay = new Map();
  for (const r of open) {
    const day = toDateStr(r.scheduledAt ?? r.nextTriggerAt);
    if (!day || day >= today) continue; // past days only
    const key = medicalDayKey(r.routineId, r.medicalCareItemId, toDateStr(r.scheduledAt ?? r.nextTriggerAt));
    if (!openByDay.has(key)) openByDay.set(key, []);
    openByDay.get(key).push(r);
  }

  for (const [key, list] of openByDay) {
    const logTimes = byDay.get(key);
    if (!logTimes) continue;
    const instTimes = instanceTimesByDay.get(key) || new Set();
    let spare = 0;
    for (const t of logTimes) if (!instTimes.has(t)) spare += 1;
    if (spare === 0) continue;
    list
      .slice()
      .sort((a, b) => instanceTime(a) - instanceTime(b))
      .slice(0, spare)
      .forEach((r) => covered.add(r.id));
  }
  return covered;
}

// Is this scheduled instance already logged in a DB source?
export function isInstanceResolved(reminder, index) {
  if (!reminder || !index) return false;
  const scheduledDate = toDateStr(reminder.scheduledAt ?? reminder.nextTriggerAt);
  if (!scheduledDate) return false;

  switch (reminder.type) {
    case "wellness_check": {
      // Weight is logged to health_weight_logs (no linkage) → date heuristic.
      if (reminder.checkType === "weight") {
        return index.maxWeightDate != null && index.maxWeightDate >= scheduledDate;
      }
      const byPosition = (kind) =>
        index.wellnessKeys.has(`${reminder.routineId}:${kind}:${reminder.wellnessCheckItemIndex}:${scheduledDate}`);
      if (isBuiltInWellnessType(reminder.checkType)) {
        return index.wellnessKeys.has(wellnessTypeKey(reminder.routineId, reminder.checkType, scheduledDate)) || byPosition("any");
      }
      return byPosition("custom") || byPosition("any");
    }
    case "photo_check": {
      const max = index.maxPhotoDateByArea.get(reminder.relatedBodyArea);
      return max != null && max >= scheduledDate;
    }
    case "medical_care": {
      const t = new Date(
        reminder.scheduledAt ?? reminder.nextTriggerAt,
      ).getTime();
      return (
        !Number.isNaN(t) &&
        index.medicalKeys.has(
          `${reminder.routineId}:${reminder.medicalCareItemId}:${t}`,
        )
      );
    }
    default:
      // vet_appointment is resolved upstream by status; other types not reconciled.
      return false;
  }
}

// Which recurring check an instance belongs to, for wellness and photo checks; null for every other type. Doses
// (medical care) and vet appointments are NOT grouped: each missed dose is its own fact.
export function checkGroupKey(reminder) {
  if (!reminder || reminder.routineId == null) return null;
  if (reminder.type === "wellness_check") {
    return `w:${reminder.routineId}:${reminder.checkType ?? ""}:${reminder.wellnessCheckItemIndex ?? ""}`;
  }
  if (reminder.type === "photo_check") {
    return `p:${reminder.routineId}:${reminder.relatedBodyArea ?? ""}`;
  }
  return null;
}

// The newest past-due instance of each recurring check. A weekly "Chequeo de bienestar" never done showed one
// "Vencidos" card per missed Sunday, back to the start of the 30-day window (TestFlight build 44: cards from
// 15 November on 10 December), and a daily photo check missed for a month showed 30 cards, each skipped by hand.
// You can't do last month's check now: doing (or skipping) today's covers it.
function latestPastCheckInstances(reminders, now) {
  const latest = new Map();
  for (const r of reminders) {
    const key = checkGroupKey(r);
    if (key == null || !isPastDue(r, now)) continue;
    const cur = latest.get(key);
    if (cur == null || instanceTime(r) > instanceTime(cur)) latest.set(key, r);
  }
  return latest;
}

// Select the Overdue list: persistent-type instances scheduled in the past that are
// neither resolved (logged) nor dismissed (skipped) nor actively snoozed. `now` is
// injectable for tests. `dismissedKeys` is a Set of instance keys (reminder ids);
// `snoozes` is the store's instance-id-keyed snooze map (id → snoozedUntil ISO) —
// an actively snoozed instance is homed in the Snoozed section instead, and falls
// back here once the snooze elapses (if still past due and unresolved).
export function selectOverdueReminders({
  reminders = [],
  index,
  dismissedKeys = new Set(),
  now = new Date(),
  snoozes = {},
}) {
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const seen = new Set();
  let overdue = [];
  const latestCheck = latestPastCheckInstances(reminders, now);

  for (const reminder of reminders) {
    if (!reminder || !PERSISTENT_TYPES.has(reminder.type)) continue;

    const key = instanceKey(reminder);
    if (key == null || seen.has(key)) continue; // dedupe by id

    if (!isPastDue(reminder, now)) continue; // past only — the shared boundary

    // A check (wellness or photo) is owed once: only its newest past occurrence can be overdue. An older one is
    // replaced by the newer one, and gone once the newer one is done or skipped.
    const checkKey = checkGroupKey(reminder);
    if (checkKey != null && latestCheck.get(checkKey) !== reminder) continue;

    if (reminder.status === "completed" || reminder.status === "disabled") {
      continue;
    }
    if (dismissedKeys.has(key)) continue;
    const snoozedUntil = snoozes[key] ?? reminder.snoozedUntil;
    if (snoozedUntil && new Date(snoozedUntil).getTime() > nowMs) continue;
    if (isInstanceResolved(reminder, index)) continue;

    seen.add(key);
    overdue.push(reminder);
  }

  // A dose logged that day at a time no instance has (the time was edited later) covers one open instance that day.
  const openMedical = overdue.filter((r) => r.type === "medical_care");
  if (openMedical.length > 0) {
    const covered = resolveMedicalBySpareLogs({ open: openMedical, all: reminders, index, now });
    if (covered.size > 0) overdue = overdue.filter((r) => !covered.has(r.id));
  }

  // Most recently due first.
  overdue.sort(
    (a, b) =>
      new Date(b.scheduledAt ?? b.nextTriggerAt) -
      new Date(a.scheduledAt ?? a.nextTriggerAt),
  );
  return overdue;
}

// Build the Overdue list DETERMINISTICALLY from the routines + vet reminders alone —
// NOT from the mutable in-memory reminders store. A missed instance is re-derived
// from its routine on every call (generateOverdueInstances), so unrelated store
// activity (a future-reminder regeneration, a status flip, a notification sync) can
// never remove it; it persists until a DB log resolves it or it is dismissed. `now`
// is injected so the caller can make it reactive (tick) and tests can pin it.
export function buildOverdueReminders({
  routines = [],
  vetReminders = [],
  index,
  dismissedKeys = new Set(),
  now = new Date(),
  lookbackDays = 30,
  petId = null,
  snoozes = {},
}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const activePetId = petId != null ? String(petId) : null;
  const matchesPet = (r) =>
    activePetId == null || String(r?.petId) === activePetId;

  const generated = (routines || [])
    .filter((r) => r && r.isActive && !isRoutineDeleted(r) && matchesPet(r))
    .flatMap((r) =>
      generateOverdueInstances(r, { lookbackDays, now: nowDate }),
    );

  // Appointments age out of Overdue on the same lookback as routine instances. Without it, an appointment nobody
  // closed (a business booking the business never completed) sat in "Vencidos" for months (TestFlight 1.0.7: a
  // 22 July video consult in December). It is still listed in the Vet Record.
  const windowStart = new Date(nowDate);
  windowStart.setDate(windowStart.getDate() - lookbackDays);
  windowStart.setHours(0, 0, 0, 0);
  const recentVet = (vetReminders || []).filter((r) => {
    const at = new Date(r?.appointmentDateTime ?? r?.scheduledAt ?? r?.nextTriggerAt).getTime();
    return Number.isNaN(at) || at >= windowStart.getTime();
  });

  const candidates = [...generated, ...recentVet].filter(matchesPet);

  return selectOverdueReminders({
    reminders: candidates,
    index,
    dismissedKeys,
    now: nowDate,
    snoozes,
  });
}
