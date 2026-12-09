// Reminder pushes in the bell (TestFlight 1.0.7 feedback: "the notification is not in the bell section").
//
// Routine reminders are LOCAL notifications the phone schedules (utils/notifications.js). Nothing ever wrote them to
// the bell's list: the only writer (remindersStore.createReminderNotification) runs for hand-added reminders, never
// for the routine instances that actually ring. This module records a reminder push in the bell when the phone shows
// it, when it is tapped, and for the ones still in the notification centre when the app starts.

import * as Notifications from "expo-notifications";
import useSocialPetStore from "@/store/socialPetStore";
import { actionLabel } from "@/utils/generatedCopy";
import { formatLocalTime } from "@/utils/localeDateTime";

// The same verbs the Today cards use, by reminder type.
const ACTION_BY_TYPE = {
  feeding: "logFood",
  water: "logWater",
  walk: "startWalk",
  medication: "markGiven",
  medical_care: "markGiven",
  preventive: "markDone",
  vaccine: "markDone",
  vet_appointment: "viewDetails",
  general_check: "startCheck",
  wellness_check: "startCheck",
  weight_check: "logWeight",
  photo_check: "takePhoto",
};

// Anything before this (2001-09-09 in ms) is a time in SECONDS: iOS reports a delivered notification's `date` in
// seconds (expo-notifications EXNotificationSerializer: timeIntervalSince1970), Android in milliseconds. Read as ms,
// the iOS value landed in January 1970 ("21/1/1970" rows in the bell).
const MS_FLOOR = 1e12;

/**
 * Pure: a bell row's time as an ISO string, mending a seconds value (or a row already saved as January 1970 from one)
 * into the real time. `fallback` is used when nothing usable is given.
 */
export function bellTimestamp(value, fallback = new Date()) {
  let ms = typeof value === "number" ? value : value == null || value === "" ? NaN : Number(value);
  if (!Number.isFinite(ms)) ms = new Date(value ?? NaN).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return new Date(fallback).toISOString();
  if (ms < MS_FLOOR) ms *= 1000;
  return new Date(ms).toISOString();
}

/**
 * Pure: the bell row for a delivered reminder notification (`notification` is expo's Notification object), or null
 * when it is not a routine reminder (server pushes are already in the bell through /api/notifications).
 */
export function reminderBellRow(notification, { read = false } = {}) {
  const request = notification?.request;
  const content = request?.content;
  const data = content?.data;
  const reminderId = data?.reminderId;
  if (reminderId == null || reminderId === "") return null;
  // The telehealth consult reminder has its own screen and no Today card; it is still a reminder the person got.
  const type = data.type ?? null;
  const deliveredAt = notification?.date;
  return {
    id: `notif_${reminderId}`,
    type,
    title: content?.title ?? "",
    message: content?.body ?? "",
    timestamp: bellTimestamp(deliveredAt),
    read,
    reminderId: String(reminderId),
    petId: data.petId ?? null,
    relatedTracker: data.relatedTracker ?? null,
    relatedBodyArea: data.relatedBodyArea ?? null,
    // The dose itself (a med row in the bell is the quick way back to it, also to add a note after it was given).
    routineId: data.routineId ?? null,
    medicalCareItemId: data.medicalCareItemId ?? null,
    careType: data.careType ?? null,
    scheduledAt: data.scheduledAt ?? null,
    // What happened to the reminder since it rang (markReminderOutcome): null while it still waits for an answer.
    status: null,
    statusAt: null,
    actionLabel: actionLabel(ACTION_BY_TYPE[type] ?? "done"),
    avatar: null,
  };
}

/**
 * Add a delivered reminder notification to the bell once (one row per reminder instance). A tap marks the row read:
 * the person has just opened it.
 */
export function recordReminderPush(notification, { read = false } = {}) {
  const row = reminderBellRow(notification, { read });
  if (!row) return;
  const store = useSocialPetStore.getState();
  const existing = (store.notifications || []).find((n) => n.reminderId === row.reminderId);
  if (!existing) {
    // Added unread (addNotification counts every new row in the badge), then marked read so the badge stays right.
    store.addNotification({ ...row, read: false });
    if (read) store.markNotificationRead(row.id);
    return;
  }
  if (read && !existing.read) store.markNotificationRead(existing.id);
}

/**
 * Record reminder pushes in the bell while signed in: each one the phone shows from now on, plus those still waiting
 * in the notification centre (rang while the app was closed). Returns an unsubscribe.
 */
export function registerReminderBellCapture() {
  const sub = Notifications.addNotificationReceivedListener((notification) => {
    recordReminderPush(notification);
  });
  Promise.resolve()
    .then(() => Notifications.getPresentedNotificationsAsync?.())
    .then((presented) => {
      for (const notification of presented || []) recordReminderPush(notification);
    })
    .catch(() => {});
  return () => sub?.remove?.();
}

// What the person did with a reminder that rang. The bell keeps its row and shows this instead of the original ask.
export const REMINDER_OUTCOMES = {
  GIVEN: "given",
  DONE: "done",
  SKIPPED: "skipped",
  SNOOZED: "snoozed",
  ISSUE: "issue",
  NOTE: "note",
};
const OUTCOME_VALUES = new Set(Object.values(REMINDER_OUTCOMES));

/** Pure: the bell row changes for an outcome (status + when, and the snooze end for a snooze). */
export function reminderRowOutcomePatch(outcome, { at = new Date(), snoozedUntil = null } = {}) {
  if (!OUTCOME_VALUES.has(outcome)) return null;
  const patch = { status: outcome, statusAt: new Date(at).toISOString() };
  patch.snoozedUntil = outcome === REMINDER_OUTCOMES.SNOOZED && snoozedUntil ? new Date(snoozedUntil).toISOString() : null;
  return patch;
}

/**
 * The reminder was given / done / skipped / snoozed (on Today, or from the notification's own buttons): keep its bell
 * row and show the new status. A note added afterwards keeps the dose's status and only records that a note exists.
 * A no-op when the reminder never rang (no row).
 */
export function markReminderOutcome(reminderId, outcome, options) {
  if (reminderId == null || reminderId === "") return;
  try {
    const store = useSocialPetStore.getState();
    const row = (store.notifications || []).find((n) => n.reminderId === String(reminderId));
    if (!row) return;
    if (outcome === REMINDER_OUTCOMES.NOTE) {
      store.updateNotification?.(row.id, { hasNote: true });
      return;
    }
    const patch = reminderRowOutcomePatch(outcome, options);
    if (patch) store.updateNotification?.(row.id, patch);
    if (!row.read && outcome !== REMINDER_OUTCOMES.SNOOZED) store.markNotificationRead(row.id);
  } catch {
    // The bell is best effort: the dose itself is already saved.
  }
}

const NOTE_TYPES = new Set(["medical_care", "medication"]);
const NOTE_STATUSES = new Set([REMINDER_OUTCOMES.GIVEN, REMINDER_OUTCOMES.DONE, REMINDER_OUTCOMES.ISSUE]);

/** Pure: may this bell row offer "Add a note"? A dose that was given (or reported), carrying the dose it is about. */
export function canAddNoteFromRow(row) {
  return !!row && NOTE_TYPES.has(row.type) && NOTE_STATUSES.has(row.status) && row.reminderId != null;
}

/** Pure: the status line of a reminder row ("Given · 20:03", "Snoozed until 20:15"), or null while it still waits. */
export function reminderRowStatusLine(row, t) {
  if (!row?.status || typeof t !== "function") return null;
  const time = (iso) => (iso ? formatLocalTime(iso, { hour: "2-digit", minute: "2-digit" }) : "");
  const key = {
    [REMINDER_OUTCOMES.GIVEN]: "given",
    [REMINDER_OUTCOMES.DONE]: "done",
    [REMINDER_OUTCOMES.SKIPPED]: "skipped",
    [REMINDER_OUTCOMES.SNOOZED]: "snoozed",
    [REMINDER_OUTCOMES.ISSUE]: "issue",
  }[row.status];
  if (!key) return null;
  const at = row.status === REMINDER_OUTCOMES.SNOOZED ? row.snoozedUntil ?? row.statusAt : row.statusAt;
  return t(`notifications.reminderStatus.${key}`, { time: time(at) });
}

/** Pure: where "Add a note" on a bell row opens: Health > Today on that dose, with its note sheet open. */
export function reminderNoteRoute(row) {
  const params = { section: "today", reminderId: String(row.reminderId), note: "1" };
  if (row.petId != null && row.petId !== "") params.petId = String(row.petId);
  return { pathname: "/(tabs)/health", params };
}
