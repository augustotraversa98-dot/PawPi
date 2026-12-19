/**
 * Notification utilities for PawPi
 * Handles local notifications using expo-notifications
 */

import * as Notifications from "expo-notifications";
import { Platform, Alert, Linking } from "react-native";
import { translate } from "@/utils/appAlert";
import { gt, actionLabel } from "@/utils/generatedCopy";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { ROUTINE_TYPES } from "@/data/routinesData";
import { formatScheduledTime } from "./scheduledTimeFormat";
import { largestSameText, selectRepeatingCopies, selectExtraShownCopies } from "./repeatingNotifications";

// Configure notification behavior
/**
 * Do Not Disturb / Focus policy for notifications PawPi schedules on the phone.
 *
 * Everything respects DND by default: iOS level "active" (sound + banner, silenced by a Focus unless the
 * owner allowed PawPi in it) on the Android "default" channel (never bypasses DND). Engagement nudges and
 * the daily return reminder are always this.
 *
 * A reminder the OWNER marked urgent (the per-reminder "time-sensitive" switch) is the one exception: iOS
 * level "timeSensitive" (the app has the entitlement; iOS lets it through a Focus unless the owner turned
 * Time Sensitive off for PawPi) on the Android "urgent_reminders" channel. Android only lets a channel
 * override DND once the owner allows it in the phone's settings, so bypassDnd there is a request, not a
 * guarantee. Same idea as the lost-pet emergency push (api/utils/emergencyPush.js).
 */
export const REMINDER_INTERRUPTION_LEVEL = "active";
export const URGENT_INTERRUPTION_LEVEL = "timeSensitive";
export const DEFAULT_CHANNEL_ID = "default";
export const URGENT_CHANNEL_ID = "urgent_reminders";

/** Pure: the iOS interruption level + Android channel for one reminder. Only an explicit `true` is urgent. */
export function reminderDeliveryFor(reminder) {
  const urgent = reminder?.timeSensitive === true;
  return {
    interruptionLevel: urgent ? URGENT_INTERRUPTION_LEVEL : REMINDER_INTERRUPTION_LEVEL,
    channelId: urgent ? URGENT_CHANNEL_ID : DEFAULT_CHANNEL_ID,
  };
}

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

/**
 * Pure: does a getPermissionsAsync()/requestPermissionsAsync() response mean we
 * may schedule? Accepts the whole permissions object (or null). expo-notifications
 * exposes both a `granted` boolean and a `status` string ("granted" includes iOS
 * provisional authorization) — treat either as granted, and a missing object as not.
 *
 * @param {{granted?: boolean, status?: string}|null|undefined} permissions
 * @returns {boolean}
 */
export function isNotificationPermissionGranted(permissions) {
  if (!permissions) return false;
  if (permissions.granted === true) return true;
  return permissions.status === "granted";
}

/**
 * One-time startup init: create the Android channel and ask for permission ONCE.
 * Called from src/app/_layout.jsx on mount. Memoized so a remount / React 18
 * double-invoked effect can't stack a second "Enable Reminders" alert. The
 * per-reminder schedule path no longer asks — it reads the granted state silently.
 *
 * @returns {Promise<boolean>} whether notifications are granted after init
 */
let initNotificationsPromise = null;
export async function initNotifications() {
  if (initNotificationsPromise) return initNotificationsPromise;
  initNotificationsPromise = (async () => {
    try {
      // Android shows nothing for scheduled notifications without a channel.
      if (Platform.OS === "android") {
        await Notifications.setNotificationChannelAsync("default", {
          // The name people see in Android's notification settings, in their language.
          name: translate("permissionAlerts.remindersChannel", "Reminders"),
          importance: Notifications.AndroidImportance.HIGH,
          sound: "default",
          // Never break through the phone's Do Not Disturb for a routine reminder.
          bypassDnd: false,
        });
        // Reminders the owner marked urgent. Android honours bypassDnd only once the owner allows
        // "Override Do Not Disturb" for this channel in the phone's settings.
        await Notifications.setNotificationChannelAsync(URGENT_CHANNEL_ID, {
          name: translate("permissionAlerts.urgentRemindersChannel", "Urgent reminders"),
          importance: Notifications.AndroidImportance.MAX,
          sound: "default",
          bypassDnd: true,
        });
      }
      // The buttons on a reminder alert (Mark given / Snooze 15 min), both platforms.
      await registerReminderActionCategories();
      // Ask once (the explainer Alert lives in requestNotificationPermissions,
      // which no-ops when permission is already granted).
      return await requestNotificationPermissions();
    } catch (error) {
      console.error("Error initializing notifications:", error);
      return false;
    }
  })();
  return initNotificationsPromise;
}

// Buttons on a reminder alert (TestFlight 1.0.7, item 2.6: a time-sensitive ibuprofen alert could not be snoozed nor
// marked as given). Every alert is scheduled with categoryIdentifier = its reminder type; the types below get buttons.
// "Mark given" / "Log as usual" open the app on that dose and log it there (the save needs the signed-in session and
// shows its confirmation); "Snooze 15 min" works without opening the app (utils/notificationDeepLink handles both).
import { REMINDER_ACTIONS } from "./reminderActions";
export { REMINDER_ACTIONS, ACTION_SNOOZE_MINUTES } from "./reminderActions";

/** Pure: the category id → buttons table (titles in the phone's language). */
export function reminderActionCategories() {
  const snooze = {
    identifier: REMINDER_ACTIONS.SNOOZE,
    buttonTitle: translate("routinesUi.notificationActions.snooze", "Snooze 15 min"),
    options: { opensAppToForeground: false },
  };
  const given = {
    identifier: REMINDER_ACTIONS.GIVEN,
    buttonTitle: translate("routinesUi.notificationActions.markGiven", "Mark given"),
    options: { opensAppToForeground: true },
  };
  const asUsual = {
    identifier: REMINDER_ACTIONS.LOG_AS_USUAL,
    buttonTitle: translate("routinesUi.notificationActions.logAsUsual", "Ate as usual"),
    options: { opensAppToForeground: true },
  };
  return {
    medical_care: [given, snooze],
    medication: [given, snooze],
    feeding: [asUsual, snooze],
    walk: [snooze],
    wellness_check: [snooze],
    photo_check: [snooze],
    preventive: [snooze],
    water: [snooze],
    general_check: [snooze],
    weight_check: [snooze],
  };
}

/** Register the reminder buttons with the OS. Never throws (an old OS without categories simply shows none). */
export async function registerReminderActionCategories() {
  if (typeof Notifications.setNotificationCategoryAsync !== "function") return;
  for (const [identifier, actions] of Object.entries(reminderActionCategories())) {
    try {
      await Notifications.setNotificationCategoryAsync(identifier, actions);
    } catch (error) {
      console.warn("[notifications] could not register reminder buttons", identifier, error?.message);
    }
  }
}

/**
 * Request notification permissions from the user
 * Shows an explanation first, then requests permission.
 *
 * When the OS will no longer show its own dialog (`canAskAgain === false`: denied twice on
 * Android 13+, once on iOS, or notifications switched off in Android settings), the explainer's
 * "Enable reminders" button could do nothing. Then: at startup stay silent (no alert on every
 * launch that cannot work); after a tap (`fromUserAction`) offer the phone's settings instead.
 *
 * @param {{fromUserAction?: boolean}} [options]
 */
export async function requestNotificationPermissions({ fromUserAction = false } = {}) {
  try {
    const existing = await Notifications.getPermissionsAsync();
    if (isNotificationPermissionGranted(existing)) return true;
    const existingStatus = existing?.status;
    let finalStatus = existingStatus;

    if (existing?.canAskAgain === false) {
      if (fromUserAction) {
        Alert.alert(
          translate("permissionAlerts.remindersBlockedTitle", "Notifications are off"),
          translate("permissionAlerts.remindersBlockedBody", "Turn on notifications for PawPi in your phone's settings to get your pet's reminders."),
          [
            { text: translate("permissionAlerts.maybeLater", "Maybe later"), style: "cancel" },
            {
              text: translate("permissionAlerts.openSettings", "Open settings"),
              onPress: () => {
                Linking.openSettings().catch(() => {});
              },
            },
          ],
        );
      }
      return false;
    }

    if (existingStatus !== "granted") {
      // Show explanation modal first
      return new Promise((resolve) => {
        Alert.alert(
          translate("permissionAlerts.remindersTitle", "Enable reminders"),
          translate("permissionAlerts.remindersBody", "PawPi can remind you about feeding, walks, medication, and photo checks so your pet's care routine stays on track."),
          [
            {
              text: translate("permissionAlerts.maybeLater", "Maybe later"),
              style: "cancel",
              onPress: () => resolve(false),
            },
            {
              text: translate("permissionAlerts.enableReminders", "Enable reminders"),
              onPress: async () => {
                try {
                  const result = await Notifications.requestPermissionsAsync();
                  finalStatus = result?.status;
                  resolve(isNotificationPermissionGranted(result));
                } catch (error) {
                  // A native failure here used to leave this promise (and the caller) hanging.
                  console.error("Error requesting notification permissions:", error);
                  resolve(false);
                }
              },
            },
          ],
        );
      });
    }

    return finalStatus === "granted";
  } catch (error) {
    console.error("Error requesting notification permissions:", error);
    return false;
  }
}

// =========================================================================
// Early-reminder lead-time (OS-notification only)
//
// ScheduleBlock's "Early reminder" picker writes a `reminderTiming` lead-time
// onto the routine item. We honor it by scheduling the OS notification at
// (event − leadTime) WITHOUT moving the stored instance: nextTriggerAt /
// scheduledAt / id stay pinned to the event time, so Today, overdue, and the
// dismissal-resolution key are all unchanged. Only the heads-up alert moves
// earlier — the iOS-faithful behavior.
//
// `LEAD_TIME_MS` mirrors ScheduleBlock's EARLY_REMINDER_OPTIONS values verbatim
// (on_time / 5m / 15m / 30m / 1h / 1d / 1w). Keep the two in sync; do not invent
// new option values here.
// =========================================================================
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

export const LEAD_TIME_MS = {
  on_time: 0,
  "5m": 5 * MINUTE_MS,
  "15m": 15 * MINUTE_MS,
  "30m": 30 * MINUTE_MS,
  "1h": HOUR_MS,
  "1d": DAY_MS,
  "1w": 7 * DAY_MS,
};

/**
 * Resolve a reminderTiming option to a millisecond lead-time. Absent, "on_time",
 * and unknown values all map to 0 (no shift ⇒ current at-event behavior).
 */
export function resolveLeadTimeMs(reminderTiming) {
  if (!reminderTiming) return 0;
  return LEAD_TIME_MS[reminderTiming] ?? 0;
}

/**
 * Resolve the item-level reminderTiming for a generated reminder instance,
 * dispatched by routine TYPE. The generator does not carry reminderTiming onto
 * instances, so we read it back off the source routine (passed in from the
 * store, where the routine is in scope).
 *
 * Returns null for every path that already applies its own offset elsewhere —
 * vet appointments (useVetAppointmentReminders) and medical-care vaccine items
 * (reminderGenerator) — so they are never double-offset. P3 adds a branch per
 * routine type as each modal adopts ScheduleBlock.
 */
export function resolveReminderTiming(reminder, routine) {
  if (!reminder || !routine) return null;

  switch (reminder.type) {
    case ROUTINE_TYPES.WELLNESS_CHECK: {
      const items = Array.isArray(routine.wellnessCheckItems)
        ? routine.wellnessCheckItems
        : [];
      const item = items[reminder.wellnessCheckItemIndex];
      return item?.reminderTiming ?? null;
    }
    case ROUTINE_TYPES.PHOTO_CHECK: {
      const schedules = Array.isArray(routine.photoCheckSchedule)
        ? routine.photoCheckSchedule
        : [];
      const schedule = schedules[reminder.photoCheckScheduleIndex];
      return schedule?.reminderTiming ?? null;
    }
    case ROUTINE_TYPES.MEDICAL_CARE: {
      const items = Array.isArray(routine.medicalCareItems)
        ? routine.medicalCareItems
        : [];
      const item = items.find((i) => i.id === reminder.medicalCareItemId);
      // Only the dose-course subtypes drive ScheduleBlock and carry a lead-time.
      // Vaccine owns its due-offset (applied in the generator) and the other
      // preventives have no lead-time — they must never be offset here.
      if (item && (item.type === "medication" || item.type === "supplement")) {
        return item.reminderTiming ?? null;
      }
      return null;
    }
    // P3 extension point: feeding / walk / general_check / weight_check /
    // preventive get a branch here as their modals adopt ScheduleBlock.
    // vet_appointment + medical-care vaccine stay absent (they own their offset
    // already).
    default:
      return null;
  }
}

/**
 * Pure: build the OS notification {title, body} for a reminder.
 *
 * - On-time (leadMs falsy / 0): UNCHANGED — title "<icon> <title>", body is the
 *   raw reminder.description (kept byte-for-byte, undefined included).
 * - Early (leadMs > 0): a heads-up, because the in-app "Next Up" list only spans
 *   a few hours so the push is the only early artifact the user sees. The title is
 *   prefixed so it doesn't read as a do-it-now task, and the body names the real
 *   due day/time via formatScheduledTime(eventTime, triggerTime) — "Tomorrow" is
 *   thus computed relative to the day the alert fires, never derived from the id.
 *   e.g. body "Time for breakfast\nDue Tomorrow 09:00".
 *
 * @param {Object} reminder
 * @param {{eventTime: Date, triggerTime: Date, leadMs: number}} timing
 * @returns {{title: string, body: string|undefined}}
 */
export function buildReminderNotificationContent(
  reminder,
  { eventTime, triggerTime, leadMs } = {},
) {
  const config = getReminderConfig(reminder.type, reminder.careType);
  // With several dogs, "Medication" alone does not say whose it is: name the dog first ("Mango · Apoquel").
  const label = reminderLabel(reminder);

  // On-time path: "<icon> <dog> · <title>", body is the raw reminder.description.
  if (!(leadMs > 0)) {
    return { title: `${config.icon} ${label}`, body: reminder.description };
  }

  const dueLine = `${translate("routinesUi.scheduledTime.duePrefix", "Due")} ${formatScheduledTime(eventTime, triggerTime)}`;
  const body = reminder.description
    ? `${reminder.description}\n${dueLine}`
    : dueLine;
  return { title: `${config.icon} ${translate("routinesUi.scheduledTime.upcomingPrefix", "Upcoming:")} ${label}`, body };
}

// The reminder's title, led by its dog's name when the store knows it (reminder.petName).
function reminderLabel(reminder) {
  const petName = typeof reminder?.petName === "string" ? reminder.petName.trim() : "";
  if (!petName) return reminder.title;
  return gt("routinesUi.scheduledTime.forPet", "{{petName}} · {{title}}", {
    petName,
    title: reminder.title ?? "",
  });
}

/**
 * Pure: what a pending alarm says and when it rings, as one string. Stored on the notification (data.alertKey) so a later
 * pass can tell "already armed exactly like this" from "armed with an old time or text".
 */
export function reminderAlertKey(reminder, reminderTiming) {
  const fireAt = new Date(reminder?.nextTriggerAt).getTime() - resolveLeadTimeMs(reminderTiming);
  // The dog's name is part of the text, so an alarm armed before the name was known (or before a rename) is re-armed.
  return [fireAt, reminder?.title ?? "", reminder?.description ?? "", reminder?.petName ?? ""].join("|");
}

/**
 * Schedule a local notification for a reminder
 * @param {Object} reminder - The reminder object
 * @param {string} [reminderTiming] - Early-reminder lead-time option (e.g. "1h").
 *   When set, the OS notification fires at (nextTriggerAt − leadTime); the
 *   reminder instance itself is NOT modified. Absent/"on_time" ⇒ fire at event.
 * @returns {Promise<string|null>} - The notification ID or null if failed
 */
export async function scheduleReminderNotification(reminder, reminderTiming) {
  try {
    // Silent guard — startup (initNotifications) already asked. Never pop an
    // Alert here: this runs once per reminder in the load loop and would stack.
    const permissions = await Notifications.getPermissionsAsync();
    if (!isNotificationPermissionGranted(permissions)) {
      return null;
    }

    const eventTime = new Date(reminder.nextTriggerAt);
    const leadMs = resolveLeadTimeMs(reminderTiming);
    // Fire the heads-up early; the stored instance stays at the event time.
    const triggerTime =
      leadMs > 0 ? new Date(eventTime.getTime() - leadMs) : eventTime;
    const now = new Date();

    // Don't schedule if the (possibly lead-shifted) trigger is in the past. With
    // a lead-time this can skip an alert whose event is still upcoming — that's
    // intentional: we never schedule a past trigger.
    if (triggerTime < now) {
      if (__DEV__) {
        console.warn(
          `[notifications] skipping past reminder ${reminder.id} — trigger ${triggerTime.toISOString()}`,
        );
      }
      return null;
    }

    // Build the title/body. Early (leadMs > 0) reads as a heads-up naming the
    // real due day/time; on-time is unchanged.
    const { title, body } = buildReminderNotificationContent(reminder, {
      eventTime,
      triggerTime,
      leadMs,
    });

    // DETERMINISTIC identifier = the reminder's own id (flow audit F1-01). The reminders store is
    // in-memory, so every relaunch regenerates the 14-day window; with the OS-assigned random id
    // each launch stacked a duplicate set and the earlier ids were lost (so pause/delete/complete
    // could not cancel them). Re-scheduling the same id now REPLACES the pending request, and any
    // code can cancel by `reminder.id` after a restart.
    const delivery = reminderDeliveryFor(reminder);
    const notificationId = await Notifications.scheduleNotificationAsync({
      ...(reminder.id ? { identifier: String(reminder.id) } : {}),
      content: {
        title,
        body,
        data: {
          reminderId: reminder.id,
          petId: reminder.petId ?? null,
          type: reminder.type,
          relatedTracker: reminder.relatedTracker,
          relatedBodyArea: reminder.relatedBodyArea,
          // The dose this alert is about, so its buttons (Mark given / Snooze) and its bell row can act on it even when
          // the app was closed and has not read the routines yet.
          routineId: reminder.routineId ?? null,
          medicalCareItemId: reminder.medicalCareItemId ?? null,
          careType: reminder.careType ?? null,
          scheduledAt: reminder.scheduledAt ?? reminder.nextTriggerAt ?? null,
          alertKey: reminderAlertKey(reminder, reminderTiming),
        },
        sound: true,
        priority: reminder.timeSensitive
          ? Notifications.AndroidNotificationPriority.HIGH
          : Notifications.AndroidNotificationPriority.DEFAULT,
        // iOS: respect Focus / DND unless the owner marked this reminder urgent (see reminderDeliveryFor).
        interruptionLevel: delivery.interruptionLevel,
        categoryIdentifier: reminder.type,
      },
      // SDK 54 (expo-notifications 0.32) rejects a bare Date — the trigger must
      // be typed. channelId routes Android to the "default" channel
      // initNotifications() creates; iOS ignores it.
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: triggerTime,
        channelId: delivery.channelId,
      },
    });

    return notificationId;
  } catch (error) {
    console.error("Error scheduling notification:", error);
    return null;
  }
}

/**
 * Cancel a scheduled notification
 * @param {string} notificationId - The notification ID to cancel
 */
export async function cancelNotification(notificationId) {
  try {
    if (notificationId) {
      await Notifications.cancelScheduledNotificationAsync(notificationId);
    }
  } catch (error) {
    console.error("Error canceling notification:", error);
  }
}

// Routine-instance reminder ids look like `reminder_<routine>_<item>_<date>…` (reminderGenerator).
const ROUTINE_REMINDER_ID = /^reminder_/;

const asStringSet = (values) =>
  values == null ? null : new Set([...values].filter((v) => v != null).map(String));

/**
 * Pure: the ONE rule for "which pending OS notifications must be cancelled". Returns their identifiers.
 *
 *   • lostPetIds   — every pending notification tagged with one of these pets, whatever its kind (access to the dog was lost).
 *   • resolvedKeys — notifications whose reminder id is in this set (the instance no longer needs an alert).
 *   • validIds     — the routine-instance reminder ids that SHOULD be armed for the pets in `scopePetIds`. When given:
 *       – LEGACY duplicates (a routine instance whose OS identifier is not its own reminder id, armed by an older build
 *         with a random id) are cancelled; the same instance is re-armed under its deterministic id by the load that
 *         precedes this sweep;
 *       – ORPHANS (a routine instance of a scoped pet that is no longer generated: routine deleted, paused or edited,
 *         including the case where the pet has no routine left at all) are cancelled.
 *     Notifications of pets outside the scope, untagged ones and non-routine ones are never orphans.
 */
export function selectAlarmsToCancel(pending, { resolvedKeys, lostPetIds, validIds, scopePetIds } = {}) {
  const lost = asStringSet(lostPetIds) ?? new Set();
  const resolved = asStringSet(resolvedKeys) ?? new Set();
  const valid = asStringSet(validIds);
  const scope = asStringSet(scopePetIds) ?? new Set();
  const out = [];
  for (const n of pending || []) {
    const identifier = n?.identifier;
    if (!identifier) continue;
    const data = n?.content?.data || {};
    const petId = data.petId != null ? String(data.petId) : null;
    if (petId != null && lost.has(petId)) {
      out.push(identifier);
      continue;
    }
    const rid = data.reminderId;
    if (typeof rid !== "string") continue;
    if (resolved.has(rid)) {
      out.push(identifier);
      continue;
    }
    if (!valid || !ROUTINE_REMINDER_ID.test(rid)) continue;
    if (identifier !== rid) out.push(identifier);
    else if (petId != null && scope.has(petId) && !valid.has(rid)) out.push(identifier);
  }
  return out;
}

/** Pure: the stale routine alarms for one pet after a routines load (see selectAlarmsToCancel). */
export function selectStaleRoutineNotifications(pending, { petId, validReminderIds }) {
  return selectAlarmsToCancel(pending, {
    validIds: validReminderIds || [],
    scopePetIds: petId == null ? [] : [petId],
  });
}

/**
 * Cancel every pending OS notification that selectAlarmsToCancel picks. Never throws; a no-op if the OS list can't be
 * read. Resolves to the cancelled identifiers and the reminder ids they carried.
 */
export async function cancelSelectedAlarms(criteria) {
  const cancelled = { identifiers: [], reminderIds: [] };
  try {
    const pending = await Notifications.getAllScheduledNotificationsAsync();
    const selected = new Set(selectAlarmsToCancel(pending, criteria));
    for (const n of pending || []) {
      if (!selected.has(n.identifier)) continue;
      try {
        await Notifications.cancelScheduledNotificationAsync(n.identifier);
        cancelled.identifiers.push(n.identifier);
        if (n.content?.data?.reminderId != null) cancelled.reminderIds.push(n.content.data.reminderId);
      } catch (error) {
        console.error("Error canceling notification:", error);
      }
    }
  } catch (error) {
    console.error("Error canceling selected notifications:", error);
  }
  return cancelled;
}

/**
 * Sweep the OS pending list after `loadRoutines` armed the current window for `petId`.
 * Runs even when the load generated NO reminder (the pet's last routine was removed). Never throws.
 * Resolves to the number of notifications cancelled.
 */
export async function reconcileRoutineNotifications({ petId, validReminderIds }) {
  const { identifiers } = await cancelSelectedAlarms({
    validIds: validReminderIds || [],
    scopePetIds: petId == null ? [] : [petId],
  });
  return identifiers.length;
}

/**
 * Cancel all scheduled notifications
 */
export async function cancelAllNotifications() {
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
  } catch (error) {
    console.error("Error canceling all notifications:", error);
  }
}

/**
 * Get all scheduled notifications
 */
export async function getScheduledNotifications() {
  try {
    return await Notifications.getAllScheduledNotificationsAsync();
  } catch (error) {
    console.error("Error getting scheduled notifications:", error);
    return [];
  }
}

// =========================================================================
// Daily-return reminder (ticket 2.98)
//
// A gentle once-a-day local "come back" nudge, part of the activation checklist. Scheduled EXACTLY
// ONCE (idempotent via a persisted id) and only while OS permission is granted, so a re-render never
// double-schedules. Cancel + forget cleanly when permission is revoked.
// =========================================================================
const DAILY_RETURN_KEY = "pawpi.dailyReturnReminderId";
// The body text the scheduled daily-return notification was created with. The OS bakes the text in at
// schedule time, so we compare against it to RE-schedule (same deterministic id => replace, never
// duplicate) when the language or the pet name changes.
const DAILY_RETURN_BODY_KEY = "pawpi.dailyReturnReminderBody";
const DAILY_RETURN_HOUR = 10; // mid-morning, local device time
const DAILY_RETURN_MINUTE = 0;

/**
 * Async: is the OS notification permission currently granted? (Reads getPermissionsAsync.)
 * @returns {Promise<boolean>}
 */
export async function getNotificationPermissionGranted() {
  try {
    const permissions = await Notifications.getPermissionsAsync();
    return isNotificationPermissionGranted(permissions);
  } catch (error) {
    console.error("Error reading notification permission:", error);
    return false;
  }
}

// Deterministic OS identifier: scheduling the same identifier REPLACES the pending request instead of
// adding a second one, so even two racing calls can never leave two daily notifications behind.
export const DAILY_RETURN_IDENTIFIER = "pawpi-daily-return";
const DAILY_RETURN_DATA = { kind: "daily_return" };

/**
 * Is this pending OS notification a daily-return reminder (current OR legacy)?
 * Legacy ones (builds <= 1.0.5) have a random OS id, no data marker and a DAILY trigger at 10:00
 * titled "PawPi"; they could be orphaned because only the LAST scheduled id was ever persisted.
 * Never matches routine reminders (data.reminderId), engagement nudges (data.category / DATE
 * triggers) or anything that is not a repeating 10:00 trigger.
 */
export function isDailyReturnRequest(req) {
  const content = req?.content ?? {};
  const data = content.data ?? {};
  if (data.kind === DAILY_RETURN_DATA.kind) return true;
  if (data.reminderId != null || data.category != null || data.petId != null) return false;
  if (content.title !== "PawPi") return false;
  const trigger = req?.trigger ?? {};
  const dc = trigger.dateComponents ?? {};
  const hour = trigger.hour ?? dc.hour;
  const minute = trigger.minute ?? dc.minute;
  const repeating = trigger.type === "daily" || trigger.repeats === true;
  const hasCalendarDay = dc.day != null || dc.month != null || dc.year != null;
  return repeating && !hasCalendarDay && hour === DAILY_RETURN_HOUR && minute === DAILY_RETURN_MINUTE;
}

// Cancel every daily-return request except `keepId`. Best effort — never throws.
async function cancelStrayDailyReturns(keepId) {
  try {
    const pending = (await Notifications.getAllScheduledNotificationsAsync?.()) ?? [];
    await Promise.all(
      pending
        .filter((req) => req?.identifier !== keepId && isDailyReturnRequest(req))
        .map((req) => Notifications.cancelScheduledNotificationAsync(req.identifier)),
    );
  } catch (error) {
    console.error("Error sweeping duplicate daily return reminders:", error);
  }
}

// Everything that adds, replaces or removes the daily nudge (ensure, cancel, cleanup) goes through this one line, so two
// of them never interleave: a cleanup can not read the list while a schedule is half done, and a sign-out can not be
// undone by a run that was already waiting. Tasks never throw. A task that gets no answer from the phone for
// NUDGE_TASK_TIMEOUT_MS is given up on (it resolves to `fallback`), so one stuck call can never block a sign-out's cancel.
const NUDGE_TASK_TIMEOUT_MS = 15 * 1000;
let nudgeTail = Promise.resolve();
function runOneAtATime(task, fallback = null) {
  const run = nudgeTail.then(() => {
    let timer;
    const gaveUp = new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallback), NUDGE_TASK_TIMEOUT_MS);
    });
    return Promise.race([task(), gaveUp]).finally(() => clearTimeout(timer));
  });
  nudgeTail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

// The newest text asked for and not yet scheduled, and the run that will schedule it. A text that arrives while a run
// is in flight is scheduled right after it (it used to be dropped, which left the generic "your pet" text when the
// pet's name loaded a moment late).
let dailyReturnWanted = null;
let dailyReturnRun = null;

/** Pure: the daily-return nudges to cancel so exactly one stays (the fixed id if it is there, else the first). */
export function selectExtraDailyReturns(pending) {
  const daily = (Array.isArray(pending) ? pending : []).filter((req) => req?.identifier && isDailyReturnRequest(req));
  const keep = daily.find((req) => req.identifier === DAILY_RETURN_IDENTIFIER) ?? daily[0];
  return daily.filter((req) => req !== keep).map((req) => req.identifier);
}

async function doEnsureDailyReturnReminder(body) {
  try {
    const permissions = await Notifications.getPermissionsAsync();
    if (!isNotificationPermissionGranted(permissions)) return null;

    const resolvedBody =
      body ||
      gt("generatedUi.dailyReturnBody", "Your pet would love to see you today 🐾");

    const existing = await AsyncStorage.getItem(DAILY_RETURN_KEY);
    if (existing === DAILY_RETURN_IDENTIFIER) {
      const scheduledBody = await AsyncStorage.getItem(DAILY_RETURN_BODY_KEY);
      if (scheduledBody === resolvedBody) {
        // Already on the deterministic id with the right text; just make sure no legacy duplicate
        // is still pending.
        await cancelStrayDailyReturns(DAILY_RETURN_IDENTIFIER);
        return existing;
      }
      // The text changed (the owner switched language, or renamed the pet) -> fall through and
      // re-schedule under the same identifier so the notification speaks the current language.
    }

    // First run (or migrating from a legacy random id): drop EVERY daily-return request, including
    // orphans the old code lost track of, then schedule exactly one under the deterministic id.
    await cancelStrayDailyReturns(null);
    if (existing) {
      try {
        await Notifications.cancelScheduledNotificationAsync(existing);
      } catch {
        // already gone
      }
    }

    const id = await Notifications.scheduleNotificationAsync({
      identifier: DAILY_RETURN_IDENTIFIER,
      content: {
        title: "PawPi",
        body: resolvedBody,
        sound: true,
        interruptionLevel: REMINDER_INTERRUPTION_LEVEL,
        data: DAILY_RETURN_DATA,
      },
      // Repeats every day at the given local time. Typed trigger (SDK 54); channelId routes
      // Android to the "default" channel initNotifications() creates, iOS ignores it.
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DAILY,
        hour: DAILY_RETURN_HOUR,
        minute: DAILY_RETURN_MINUTE,
        channelId: "default",
      },
    });
    await AsyncStorage.setItem(DAILY_RETURN_KEY, id);
    await AsyncStorage.setItem(DAILY_RETURN_BODY_KEY, resolvedBody);
    return id;
  } catch (error) {
    console.error("Error scheduling daily return reminder:", error);
    return null;
  }
}

/**
 * Schedule the daily-return reminder EXACTLY ONCE. No-ops if permission isn't granted or if it's
 * already scheduled (persisted id), so calling it on every render / re-enable is safe.
 *
 * Concurrency: check-then-schedule spans several awaits, and the caller's effect re-fires (permission
 * flips true, pet name / `t` identity changes), so two calls can overlap. They run one at a time (runOneAtATime) and
 * share one run, with the NEWEST text winning, AND the OS request has a deterministic identifier, so a
 * duplicate can not be created even across a race the in-memory guard misses. Production bug
 * 2026-11-13: the same "…le encantaría verte hoy" notification arrived twice at 10:00.
 * @param {string} [body] pre-localized notification body (the caller passes t(...) for EN/ES)
 * @returns {Promise<string|null>} the scheduled id (existing or new), or null when not scheduled
 */
export function ensureDailyReturnReminder(body) {
  dailyReturnWanted = { body };
  if (!dailyReturnRun) {
    dailyReturnRun = runOneAtATime(async () => {
      let id = null;
      try {
        while (dailyReturnWanted) {
          const { body: next } = dailyReturnWanted;
          dailyReturnWanted = null;
          id = await doEnsureDailyReturnReminder(next);
        }
      } finally {
        dailyReturnRun = null;
      }
      return id;
    });
  }
  return dailyReturnRun;
}

async function doCancelDailyReturnReminder() {
  try {
    const existing = await AsyncStorage.getItem(DAILY_RETURN_KEY);
    if (existing) {
      await Notifications.cancelScheduledNotificationAsync(existing);
      await AsyncStorage.removeItem(DAILY_RETURN_KEY);
      await AsyncStorage.removeItem(DAILY_RETURN_BODY_KEY);
    }
    await cancelStrayDailyReturns(null);
  } catch (error) {
    console.error("Error canceling daily return reminder:", error);
  }
}

/**
 * Cancel + forget the daily-return reminder (e.g. permission revoked, sign-out). Safe to call anytime. Drops a run that
 * is still waiting, so the nudge does not come back after a sign-out.
 */
export function cancelDailyReturnReminder() {
  dailyReturnWanted = null;
  return runOneAtATime(doCancelDailyReturnReminder);
}

async function doCleanUpDuplicateNudges() {
  const report = { daily_before: 0, daily_after: 0, same_pending: 0, same_shown: 0, result: "ok" };
  try {
    let pending = null;
    try {
      pending = await Notifications.getAllScheduledNotificationsAsync();
    } catch (error) {
      console.error("Error reading pending notifications:", error);
    }
    if (!Array.isArray(pending)) {
      report.result = "list_failed";
      return report;
    }
    report.daily_before = pending.filter((req) => isDailyReturnRequest(req)).length;
    report.same_pending = largestSameText(pending);

    // Exactly one daily nudge stays, and one of every other identical repeating notification (any shape, any text).
    const extra = new Set([
      ...selectExtraDailyReturns(pending),
      ...selectRepeatingCopies(pending, { preferId: DAILY_RETURN_IDENTIFIER }),
    ]);
    for (const identifier of extra) {
      try {
        await Notifications.cancelScheduledNotificationAsync(identifier);
      } catch (error) {
        console.error("Error canceling duplicate notification:", error);
      }
    }

    // Count what is really left, not what we meant to leave.
    let after = pending;
    if (extra.size > 0) {
      try {
        after = await Notifications.getAllScheduledNotificationsAsync();
      } catch {
        after = null;
      }
    }
    if (Array.isArray(after)) report.daily_after = after.filter((req) => isDailyReturnRequest(req)).length;
    else {
      report.daily_after = report.daily_before;
      report.result = "list_failed";
    }

    try {
      const shown = await Notifications.getPresentedNotificationsAsync();
      if (!Array.isArray(shown)) throw new Error("no list");
      report.same_shown = largestSameText(shown.map((n) => n?.request));
      // Also clear the duplicates themselves: a daily nudge that already fired a few times this
      // week should not sit in the tray/notification-center as several identical rows — only the
      // most recently delivered one stays.
      const extraShown = selectExtraShownCopies(shown, { preferId: DAILY_RETURN_IDENTIFIER });
      for (const identifier of extraShown) {
        try {
          await Notifications.dismissNotificationAsync?.(identifier);
        } catch (error) {
          console.error("Error dismissing duplicate shown notification:", error);
        }
      }
    } catch {
      if (report.result === "ok") report.result = "shown_failed";
    }
  } catch (error) {
    console.error("Error cleaning up duplicate notifications:", error);
    report.result = "list_failed";
  }
  return report;
}

/**
 * Remove duplicate repeating notifications: exactly one daily nudge, and one of every other identical repeating
 * notification. Needs no permission and no screen; the app runs it at every start and return (utils/nudgeCleanup).
 * Resolves to numbers only ({ daily_before, daily_after, same_pending, same_shown, result }); never throws.
 */
export function cleanUpDuplicateNudges() {
  return runOneAtATime(doCleanUpDuplicateNudges, {
    daily_before: 0,
    daily_after: 0,
    same_pending: 0,
    same_shown: 0,
    result: "list_failed", // the phone never answered
  });
}

/**
 * Helper to get reminder type configuration
 */
// Medical-care reminders share one type; their icon follows the kind of care (careType).
const CARE_TYPE_CONFIG_KEY = {
  medication: "medication",
  supplement: "medication",
  vaccine: "vaccine",
  flea_tick: "preventive",
  deworming: "preventive",
  heartworm: "preventive",
  preventive: "preventive",
};

function getReminderConfig(type, careType) {
  if (type === "medical_care" && CARE_TYPE_CONFIG_KEY[careType]) {
    return getReminderConfig(CARE_TYPE_CONFIG_KEY[careType]);
  }
  const configs = {
    feeding: { icon: "🍽️", actionLabel: actionLabel("logFood") },
    water: { icon: "💧", actionLabel: actionLabel("logWater") },
    walk: { icon: "🚶", actionLabel: actionLabel("startWalk") },
    medication: { icon: "💊", actionLabel: actionLabel("markGiven") },
    preventive: { icon: "🛡️", actionLabel: actionLabel("markDone") },
    vaccine: { icon: "💉", actionLabel: actionLabel("markDone") },
    vet_appointment: { icon: "🩺", actionLabel: actionLabel("viewDetails") },
    general_check: { icon: "✅", actionLabel: actionLabel("startCheck") },
    weight_check: { icon: "⚖️", actionLabel: actionLabel("logWeight") },
    photo_check: { icon: "📸", actionLabel: actionLabel("takePhoto") },
    telehealth: { icon: "📹", actionLabel: actionLabel("joinCall") },
  };
  return configs[type] || { icon: "📌", actionLabel: actionLabel("done") };
}

/**
 * Set up notification response listener
 * This handles what happens when the user taps a notification
 */
export function addNotificationResponseListener(callback) {
  return Notifications.addNotificationResponseReceivedListener(callback);
}

/**
 * Set up notification received listener
 * This handles what happens when a notification is received while app is open
 */
export function addNotificationReceivedListener(callback) {
  return Notifications.addNotificationReceivedListener(callback);
}
