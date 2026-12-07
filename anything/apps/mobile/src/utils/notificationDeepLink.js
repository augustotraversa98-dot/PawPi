// Notification tap → route (AUDIT_2026-09 A-08).
//
// Two tap sources share one mapping:
//   1. In-app reminder rows on the Notifications screen (handleNotificationTap).
//   2. OS notification taps — local reminders scheduled by utils/notifications.js (data:
//      {reminderId, type, relatedTracker, relatedBodyArea}) and server pushes from
//      BN2 (data: {type, subjectRef}).
// Before this module, (1) pushed /(tabs)/health and then nothing per type (and twice on the
// default branch), and (2) had no listener at all — a push tap only foregrounded the app.
//
// Cold start: a tap that LAUNCHES the app must not navigate before the EntryPoint has made
// its own routing decision (its <Redirect> would replace the deep link). The response is
// parked until the EntryPoint calls markNavigationReady(), which flushes it.

import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { ROUTINE_TYPES } from "@/data/routinesData";
import { refreshSharing } from "@/utils/sharingRefresh";
import { queryClient as appQueryClient } from "@/utils/queryClient";
import { recordReminderPush } from "@/utils/reminderBell";

const HEALTH_ROUTE = "/(tabs)/health";
const INBOX_ROUTE = "/notifications";
// Where an owner creates routines/reminders (the same screen the "Set your first reminder" checklist
// item opens).
const REMINDERS_ROUTE = "/(tabs)/more/reminders";
// Where an owner answers a business that asks to see a record.
const DATA_ACCESS_ROUTE = "/(tabs)/more/data-access";
const OWNER_ACCESS_TYPES = new Set([
  "care_access_requested",
  "care_share_accepted",
  "care_share_declined",
]);

// Pushes that say an access, or something waiting to become one, has changed.
const SHARING_CHANGE_TYPES = new Set([
  ...OWNER_ACCESS_TYPES,
  "care_share_offered",
  "care_access_granted",
  "care_access_revoked",
]);

// Family sharing (pet_share_*, subject_ref = the PET id). The invitee answers an invite on "Shared with me"; the owner
// sees who helps with a dog on that dog's Manage tab. A revoke / owner deletion has nothing left to open.
const PET_SHARE_TYPES = new Set([
  "pet_share_invite",
  "pet_share_accepted",
  "pet_share_declined",
  "pet_share_revoked",
  "pet_share_left",
  "pet_share_owner_deleted",
]);
const PET_SHARE_OWNER_TYPES = new Set(["pet_share_accepted", "pet_share_declined", "pet_share_left"]);
// Query keys a family-sharing change makes stale: the invitee's list, the owner's list, the pets themselves.
const PET_SHARE_KEYS = [["shared-with-me"], ["pet-grants"], ["pets"], ["household"]];

const HEALTH_TODAY = { pathname: HEALTH_ROUTE, params: { section: "today" } };
// Engagement nudges scheduled on the phone (utils/engagementNotifications, utils/notifications DAILY_RETURN_DATA).
const STREAK_CATEGORY = "streak";
const DAILY_RETURN_KIND = "daily_return";

/**
 * Where a SERVER notification type opens when it has a screen of its own, or null when the in-app inbox (which shows
 * the full sentence) is the right place. Shared by the OS push tap and the inbox row tap so both go to the same screen.
 * Only routes that exist and need no other parameter than the ones given here.
 */
export function serverNotificationRoute(type, subjectRef) {
  if (type === "pet_share_invite") return { pathname: "/pet-sharing", params: { tab: "shared" } };
  if (PET_SHARE_OWNER_TYPES.has(type)) {
    return subjectRef != null && subjectRef !== ""
      ? { pathname: "/pet-sharing", params: { petId: String(subjectRef) } }
      : { pathname: "/pet-sharing" };
  }
  // A friend's dog is missing / someone saw mine: the lost & found board (subject_ref is a pet OR a report id).
  if (type === "lost_alert") return { pathname: "/lost-found" };
  // Pack streak invites, answers and boops are answered on the Pack streaks card in Health > Today.
  if (type === "pack_invite" || type === "pack_accepted" || type === "boop") return HEALTH_TODAY;
  // A vet sent a treatment reminder (0177): it is reviewed and accepted on Health > Today.
  if (type === "care_plan_sent") return HEALTH_TODAY;
  // Business (staff) pushes: the business hub tab that lists it.
  if (type === "biz_booking" || type === "biz_booking_change") return { pathname: "/business/bookings" };
  if (type === "biz_message") return { pathname: "/business/messages" };
  // "Rex's week" / "We miss you, Rex": open that screen for THAT dog (subject_ref = pet id) instead of the inbox,
  // where a second tap then opened the ACTIVE dog's — the wrong dog for a multi-dog owner.
  if (type === "weekly_digest" || type === "winback") {
    const pathname = type === "weekly_digest" ? "/weekly-digest" : "/welcome-back";
    return subjectRef != null && subjectRef !== "" ? { pathname, params: { petId: String(subjectRef) } } : { pathname };
  }
  // A walker's incoming request ("walk now"): straight to the walker workspace where it is answered.
  if (type === "walk_request_targeted" || type === "walk_request_broadcast") return { pathname: "/walker-walks" };
  return null;
}

// Reminder types whose home is the Vet Record section; everything else lands on Today,
// where the reminder itself is listed with its action button.
const VET_RECORD_TYPES = new Set([
  "vaccine",
  "vet_appointment",
  ROUTINE_TYPES.VACCINE,
  ROUTINE_TYPES.VET_APPOINTMENT,
]);

/** Route for a REMINDER notification (in-app row or local OS notification data). */
export function reminderTapRoute(notification) {
  const type = notification?.type;
  // A video consult reminder (utils/telehealthReminders): the consult and its Join button live on Telehealth.
  if (type === "telehealth") return { pathname: "/service/telehealth" };
  if (VET_RECORD_TYPES.has(type)) return { pathname: HEALTH_ROUTE, params: { section: "vet-record" } };
  // Today opens THIS reminder ready to log (Health > Today reads `reminderId`, switches to its dog and opens its log
  // flow), instead of a list where a past-due item sits collapsed under Overdue (TestFlight 1.0.7 feedback).
  const params = { section: "today" };
  const reminderId = notification?.reminderId;
  if (typeof reminderId === "string" && reminderId !== "") {
    params.reminderId = reminderId;
    if (notification?.petId != null && notification.petId !== "") params.petId = String(notification.petId);
  }
  return { pathname: HEALTH_ROUTE, params };
}

/**
 * Route for the `data` payload of an OS notification tap. Reminders go to Health; a request
 * to see a record goes to Data access; every other server push (bookings, walk requests,
 * messages…) opens the in-app inbox, which lists it with its own tap-through. Never returns
 * a route that does not exist; returns null only when there is nothing to open.
 */
export function pushTapRoute(data) {
  if (!data || typeof data !== "object") return { pathname: INBOX_ROUTE };
  // The "set up your first reminder" nudge opens the screen where a reminder is created.
  if (data.nudge === "reminder_setup") return { pathname: REMINDERS_ROUTE };
  if (data.reminderId != null) return reminderTapRoute(data);
  // "One more thing to finish Rex's day": the day's care is on Health > Today.
  if (data.category === STREAK_CATEGORY) return HEALTH_TODAY;
  // "Your pup would love to see you today": the app's home, not an inbox that never lists it.
  if (data.kind === DAILY_RETURN_KIND) return { pathname: "/(tabs)" };
  // A request to see a record, or a business's answer to the owner's invitation.
  if (OWNER_ACCESS_TYPES.has(data.type)) return { pathname: DATA_ACCESS_ROUTE };
  return serverNotificationRoute(data.type, data.subjectRef) ?? { pathname: INBOX_ROUTE };
}

let navigationReady = false;
let pending = null;
const delivered = new Set();

const navigate = (route) => {
  try {
    router.push(route);
  } catch {
    // Navigation must never crash the app because of a stale notification.
  }
};

// Launch destinations that are not the signed-in app (no session, or no dog yet): a parked tap must not open an inbox or
// a dog's screen on top of them.
const OUTSIDE_APP = /^\/(welcome|onboarding)/;

/**
 * Called by the EntryPoint once its own redirect is in place; flushes a parked deep link. `destination` is where the
 * EntryPoint sent the person: a parked tap is dropped when that is sign-in or onboarding.
 */
export function markNavigationReady(destination) {
  navigationReady = true;
  if (pending) {
    const route = pending;
    pending = null;
    if (typeof destination === "string" && OUTSIDE_APP.test(destination)) return;
    navigate(route);
  }
}

/** Marks what a notification changes as out of date, so the screen it opens (or the one on screen) reads it again. */
export function refreshForNotification(queryClient, data) {
  const type = data?.type;
  if (!queryClient || !type) return;
  try {
    if (SHARING_CHANGE_TYPES.has(type)) refreshSharing(queryClient);
    if (PET_SHARE_TYPES.has(type)) {
      for (const queryKey of PET_SHARE_KEYS) queryClient.invalidateQueries({ queryKey });
    }
    // A vet sent a treatment: Health > Today lists it for review.
    if (type === "care_plan_sent") queryClient.invalidateQueries({ queryKey: ["care-plans"] });
  } catch {
    // A refresh is best effort.
  }
}

function deliver(response) {
  const request = response?.notification?.request;
  const id = request?.identifier;
  if (id) {
    if (delivered.has(id)) return; // the launch tap can arrive via both paths
    delivered.add(id);
  }
  const data = request?.content?.data;
  // A reminder push the person opened is listed in the bell too (read: they have just seen it).
  try {
    recordReminderPush(response?.notification, { read: true });
  } catch {
    // The bell row is best effort; the tap must still navigate.
  }
  // The screen a tap opens may still hold a list read before this change (5-minute staleTime): read it again.
  refreshForNotification(appQueryClient, data);
  const route = pushTapRoute(data);
  if (!route) return;
  if (navigationReady) navigate(route);
  else pending = route;
}

/**
 * Register OS notification-tap routing. Returns an unsubscribe. Handles both a tap while
 * the app is running (listener) and the tap that launched it (last response, parked until
 * markNavigationReady()).
 */
export function registerNotificationTapRouting() {
  const sub = Notifications.addNotificationResponseReceivedListener(deliver);
  Promise.resolve()
    .then(() => Notifications.getLastNotificationResponseAsync?.())
    .then((response) => {
      if (response) deliver(response);
    })
    .catch(() => {});
  return () => sub?.remove?.();
}

/**
 * While the app is open, a sharing notification means the sharing lists on screen are out of date. Returns an
 * unsubscribe.
 */
export function registerSharingNotificationRefresh(queryClient) {
  const sub = Notifications.addNotificationReceivedListener((notification) => {
    refreshForNotification(queryClient, notification?.request?.content?.data);
  });
  return () => sub?.remove?.();
}

// Test-only.
export function __resetNotificationDeepLinkForTests() {
  navigationReady = false;
  pending = null;
  delivered.clear();
}
