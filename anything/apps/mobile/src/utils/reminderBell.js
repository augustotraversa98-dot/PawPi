// Reminder pushes in the bell (TestFlight 1.0.7 feedback: "the notification is not in the bell section").
//
// Routine reminders are LOCAL notifications the phone schedules (utils/notifications.js). Nothing ever wrote them to
// the bell's list: the only writer (remindersStore.createReminderNotification) runs for hand-added reminders, never
// for the routine instances that actually ring. This module records a reminder push in the bell when the phone shows
// it, when it is tapped, and for the ones still in the notification centre when the app starts.

import * as Notifications from "expo-notifications";
import useSocialPetStore from "@/store/socialPetStore";
import { actionLabel } from "@/utils/generatedCopy";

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
  const deliveredAt = Number(notification?.date);
  return {
    id: `notif_${reminderId}`,
    type,
    title: content?.title ?? "",
    message: content?.body ?? "",
    timestamp: Number.isFinite(deliveredAt) && deliveredAt > 0
      ? new Date(deliveredAt).toISOString()
      : new Date().toISOString(),
    read,
    reminderId: String(reminderId),
    petId: data.petId ?? null,
    relatedTracker: data.relatedTracker ?? null,
    relatedBodyArea: data.relatedBodyArea ?? null,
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
