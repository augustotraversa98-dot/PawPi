import { getReminderStatus, REMINDER_STATUS } from "@/data/remindersData";
import {
  generateNotificationFromReminder,
  shouldCreateNotification,
} from "./notificationGenerator";
import useRemindersStore from "@/store/remindersStore";
import useSocialPetStore from "@/store/socialPetStore";
import { getI18n } from "react-i18next";
import { copyLanguage } from "./generatedCopy";
import { queryClient } from "./queryClient";
import { toDateStr } from "./wellnessLog";

// A feeding reminder only ever learns it's done when this exact device calls
// completeReminder() (see remindersStore.js). A meal logged any other way — the
// quick-log card on a stale reminder instance, smart entry, or another device —
// never clears it, so the sync kept re-showing "Dinner starts in 1 hour" (and the
// bell row's "Registrar comida" pill) after the meal was already logged (Tats,
// 2026-12-19). Food logs carry no reminder/meal id (free-text meal_type only), so
// this matches on the same heuristic reminderResolution.js already uses for
// weight/photo logs: same local day + same meal name.
function feedingAlreadyLogged(reminder) {
  if (reminder?.type !== "feeding" || !reminder.petId) return false;
  const logs = queryClient.getQueryData([
    "health",
    "food-logs",
    reminder.petId,
    "today",
  ]);
  if (!Array.isArray(logs) || logs.length === 0) return false;
  const day = toDateStr(reminder.scheduledAt ?? reminder.nextTriggerAt);
  const mealName = String(reminder.title ?? "").trim().toLowerCase();
  if (!day || !mealName) return false;
  return logs.some(
    (log) =>
      toDateStr(log?.logged_at) === day &&
      String(log?.meal_type ?? "").trim().toLowerCase() === mealName,
  );
}

/**
 * Pure: the text patch for a bell row that was written in another language than the current one, or null.
 * Only a row still waiting for an answer (no status) is rewritten: an answered row keeps its history. Switching the
 * app to English left "Hora de la medicación · Marcar aplicada" in the bell (QA 2026-12-12 R2-08).
 */
export function languageRefreshPatch(row, regenerated, lang) {
  if (!row || !regenerated || !lang || row.status) return null;
  if ((row.lang ?? null) === lang) return null;
  return {
    title: regenerated.title,
    message: regenerated.message,
    actionLabel: regenerated.actionLabel,
    lang,
  };
}

/**
 * Sync reminders with notification center
 * Checks all active reminders and creates notifications for due/due soon reminders
 */
export function syncRemindersToNotifications() {
  const remindersStore = useRemindersStore.getState();
  const socialStore = useSocialPetStore.getState();

  const activeReminders = remindersStore.reminders.filter(
    (r) =>
      r.status !== REMINDER_STATUS.COMPLETED &&
      r.status !== REMINDER_STATUS.DISABLED,
  );

  const existingNotifications = socialStore.notifications;

  activeReminders.forEach((reminder) => {
    const status = getReminderStatus(reminder);

    // Create notification if due soon, due now, or overdue
    if (
      status === REMINDER_STATUS.DUE_SOON ||
      status === REMINDER_STATUS.DUE_NOW ||
      status === REMINDER_STATUS.OVERDUE
    ) {
      if (feedingAlreadyLogged(reminder)) {
        remindersStore.completeReminder(reminder.id);
        return;
      }

      // Check if notification already exists for this reminder
      const existingNotif = existingNotifications.find(
        (n) => n.reminderId === reminder.id,
      );

      if (existingNotif) {
        const lang = copyLanguage();
        if (lang && existingNotif.lang !== lang && !existingNotif.status) {
          const patch = languageRefreshPatch(existingNotif, generateNotificationFromReminder(reminder), lang);
          if (patch) socialStore.updateNotification(existingNotif.id, patch);
        }
      } else if (shouldCreateNotification(reminder, existingNotifications)) {
        const notification = generateNotificationFromReminder(reminder);
        if (notification) {
          socialStore.addNotification(notification);
        }
      }
    }
  });
}

/**
 * Start background sync
 * Checks every minute for due reminders and creates notifications
 */
export function startReminderNotificationSync() {
  // Initial sync after a short delay to let stores initialize
  setTimeout(() => {
    syncRemindersToNotifications();
  }, 1000);

  // Check every minute
  const interval = setInterval(() => {
    syncRemindersToNotifications();
  }, 60000); // 60 seconds

  // A language switch rewrites the rows still waiting right away (not up to a minute later).
  let i18n = null;
  const onLanguage = () => syncRemindersToNotifications();
  try {
    i18n = getI18n();
    i18n?.on?.("languageChanged", onLanguage);
  } catch {
    i18n = null;
  }

  return () => {
    clearInterval(interval);
    try {
      i18n?.off?.("languageChanged", onLanguage);
    } catch {
      // nothing to undo
    }
  };
}

/**
 * Clean up old notifications for completed reminders
 */
export function cleanupCompletedReminderNotifications() {
  const remindersStore = useRemindersStore.getState();
  const socialStore = useSocialPetStore.getState();

  const completedReminderIds = remindersStore.reminders
    .filter((r) => r.status === REMINDER_STATUS.COMPLETED)
    .map((r) => r.id);

  // Mark notifications as read for completed reminders
  socialStore.notifications.forEach((notif) => {
    if (
      notif.reminderId &&
      completedReminderIds.includes(notif.reminderId) &&
      !notif.read
    ) {
      socialStore.markNotificationRead(notif.id);
    }
  });
}
