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
import { recordReminderPush, markReminderOutcome, REMINDER_OUTCOMES } from "@/utils/reminderBell";
import { REMINDER_ACTIONS, ACTION_SNOOZE_MINUTES } from "@/utils/reminderActions";
import AsyncStorage from "@react-native-async-storage/async-storage";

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

const hasRef = (ref) => ref != null && ref !== "";

// Booking lifecycle (0080, 0174): subject_ref = the appointment id. walk_request_accepted carries the booking created for
// the owner (subject_ref = booking id). All open that booking's summary.
export const BOOKING_NOTIFICATION_TYPES = new Set([
  "booking_requested",
  "booking_confirmed",
  "booking_declined",
  "booking_cancelled",
  "booking_rescheduled",
  // An unpaid booking's 30-minute payment hold ran out and the slot was released (0200).
  "booking_payment_expired",
  "booking_refunded",
]);
// Adoption application lifecycle (0086): subject_ref = the application id; the owner's Applications list shows it.
const ADOPTION_NOTIFICATION_TYPES = new Set(["adoption_under_review", "adoption_approved", "adoption_declined"]);
// A paw, a bark (comment) or the app's own welcome paw: subject_ref = the POST id.
export const POST_NOTIFICATION_TYPES = new Set(["paw", "bark", "welcome"]);

/**
 * The screen that shows ONE post. With the post's dog known, its profile opens with the post on top (`postId`), or with
 * its barks open for a bark (`openBarks`). Without it, /post looks the dog up first (and says so when the post is gone).
 */
export function postRoute(postId, petId, { openBarks = false } = {}) {
  if (!hasRef(postId)) return { pathname: "/(tabs)" };
  const extra = openBarks ? { openBarks: "1" } : {};
  if (hasRef(petId)) {
    return { pathname: "/pet-profile", params: { petId: String(petId), postId: String(postId), ...extra } };
  }
  return { pathname: "/post", params: { postId: String(postId), ...extra } };
}

function parseBody(body) {
  if (body == null || typeof body !== "string") return null;
  try {
    const parsed = JSON.parse(body);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Where a SERVER notification opens: the exact thing it is about (the post, the dog, the booking, the chat…), or null
 * when the in-app inbox (which shows the full sentence, and any Accept / Decline) is the right place. Shared by the OS
 * push tap and the inbox row tap so both go to the same screen. `extra` carries what the bell knows beyond the push:
 * `petId` (the post's dog, for a post notification) and `body` (business notifications carry their ids there).
 */
export function serverNotificationRoute(type, subjectRef, extra = {}) {
  // A paw, a bark or the welcome paw opens THAT post (it used to drop the person on the feed).
  if (POST_NOTIFICATION_TYPES.has(type)) {
    return postRoute(subjectRef, extra?.petId, { openBarks: type === "bark" });
  }
  // "Luna started following your pet" / "accepted your request" / "asked to follow": the other dog's profile
  // (subject_ref = that dog). A push about a pending request opens the inbox instead, where it is answered (pushTapRoute).
  if (type === "follow" || type === "follow_accepted" || type === "follow_request") {
    return hasRef(subjectRef) ? { pathname: "/pet-profile", params: { petId: String(subjectRef) } } : null;
  }
  if (BOOKING_NOTIFICATION_TYPES.has(type) || type === "walk_request_accepted") {
    return hasRef(subjectRef)
      ? { pathname: "/service/booking-summary", params: { id: String(subjectRef) } }
      : { pathname: "/service/past-bookings" };
  }
  if (ADOPTION_NOTIFICATION_TYPES.has(type)) return { pathname: "/service/adoption", params: { tab: "applications" } };
  if (type === "pet_share_invite") return { pathname: "/pet-sharing", params: { tab: "shared" } };
  if (PET_SHARE_OWNER_TYPES.has(type)) {
    return hasRef(subjectRef) ? { pathname: "/pet-sharing", params: { petId: String(subjectRef) } } : { pathname: "/pet-sharing" };
  }
  // A friend's dog is missing / someone saw mine: the lost & found board (subject_ref is a pet OR a report id).
  if (type === "lost_alert") return { pathname: "/lost-found" };
  // Pack streak invites, answers and boops are answered on the Pack streaks card in Health > Today.
  if (type === "pack_invite" || type === "pack_accepted" || type === "boop") return HEALTH_TODAY;
  // A vet sent a treatment reminder (0177, subject_ref = the pet): reviewed and accepted on Health > Today, for that dog.
  if (type === "care_plan_sent") {
    return hasRef(subjectRef)
      ? { pathname: HEALTH_ROUTE, params: { section: "today", petId: String(subjectRef) } }
      : HEALTH_TODAY;
  }
  // A document the owner sent us has been read and is waiting to be checked (0220, subject_ref = the pet): the
  // waiting list sits in Health > Medical history, for that dog.
  if (type === "record_import_ready") {
    return hasRef(subjectRef)
      ? { pathname: HEALTH_ROUTE, params: { section: "vet-record", petId: String(subjectRef) } }
      : { pathname: HEALTH_ROUTE, params: { section: "vet-record" } };
  }
  // Business (staff) notifications.
  // A booking (subject_ref = appointment id): the Bookings tab with that booking picked out.
  if (type === "biz_booking" || type === "biz_booking_change") {
    return hasRef(subjectRef)
      ? { pathname: "/business/bookings", params: { bookingId: String(subjectRef) } }
      : { pathname: "/business/bookings" };
  }
  // A customer wrote (subject_ref = thread id): that conversation, on the business side (meUserId present = staff).
  if (type === "biz_message") {
    return hasRef(subjectRef)
      ? { pathname: "/provider-chat", params: { threadId: String(subjectRef), meUserId: "" } }
      : { pathname: "/business/messages" };
  }
  // Another owner wrote (subject_ref = thread id): that DM.
  if (type === "dm_message") {
    return hasRef(subjectRef)
      ? { pathname: "/chat", params: { threadId: String(subjectRef) } }
      : { pathname: "/messages" };
  }
  if (type === "biz_adoption_application") return { pathname: "/business-adoption" };
  // A paw or a comment on one of the business's posts: that post (its comments), when the bell knows the business.
  if (type === "biz_post_engagement") {
    const providerId = parseBody(extra?.body)?.provider_id ?? extra?.providerId;
    return hasRef(subjectRef) && hasRef(providerId)
      ? { pathname: "/service/provider-post", params: { providerId: String(providerId), postId: String(subjectRef) } }
      : { pathname: "/business/profile" };
  }
  if (type === "biz_follow") return { pathname: "/business/profile" };
  // "Rex's week" / "We miss you, Rex": open that screen for THAT dog (subject_ref = pet id) instead of the inbox,
  // where a second tap then opened the ACTIVE dog's — the wrong dog for a multi-dog owner.
  if (type === "weekly_digest" || type === "winback") {
    const pathname = type === "weekly_digest" ? "/weekly-digest" : "/welcome-back";
    return hasRef(subjectRef) ? { pathname, params: { petId: String(subjectRef) } } : { pathname };
  }
  // A walker's incoming request ("walk now") or one another walker took: the walker workspace.
  if (type === "walk_request_targeted" || type === "walk_request_broadcast" || type === "walk_request_taken") {
    return { pathname: "/walker-walks" };
  }
  // Orders, reviews and payouts are managed on the web dashboard; record-access changes, finder messages and reports
  // are read on their card in the inbox.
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

// The button on a reminder alert → the explicit log action Health > Today runs on that dose (`logAction` param).
const LOG_ACTION_BY_BUTTON = {
  [REMINDER_ACTIONS.GIVEN]: "given",
  [REMINDER_ACTIONS.LOG_AS_USUAL]: "log_as_usual",
};

/** Route for a "Mark given" / "Log as usual" button: the reminder's Today route, asking Today to log it right away. */
export function reminderActionRoute(data, actionIdentifier) {
  const logAction = LOG_ACTION_BY_BUTTON[actionIdentifier];
  const route = reminderTapRoute(data);
  if (!logAction || !route?.params?.reminderId) return route;
  return { ...route, params: { ...route.params, logAction } };
}

/**
 * Route for the `data` payload of an OS notification tap. Reminders go to Health; a request
 * to see a record goes to Data access; a server push opens what it is about (serverNotificationRoute), or the in-app
 * inbox when it has no screen of its own. Never returns a route that does not exist.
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
  // A pending follow request is answered (Accept / Decline) at the top of the inbox.
  if (data.type === "follow_request") return { pathname: INBOX_ROUTE };
  return serverNotificationRoute(data.type, data.subjectRef, { petId: data.petId }) ?? { pathname: INBOX_ROUTE };
}

let navigationReady = false;
let pending = null;
// Where the EntryPoint last sent the person. A tap that arrives while that is sign-in or onboarding is dropped, as a
// parked one is (see markNavigationReady).
let readyDestination = null;
const delivered = new Set();

// A snooze from the alert's button must run once: the response that launched the app is handed back again by
// getLastNotificationResponseAsync on later launches, and re-snoozing an old alert would ring it again.
const HANDLED_SNOOZES_KEY = "pawpi:handledSnoozeActions";
const KEPT_HANDLED_SNOOZES = 20;

async function claimSnooze(key) {
  try {
    const raw = await AsyncStorage.getItem(HANDLED_SNOOZES_KEY);
    const handled = raw ? JSON.parse(raw) : [];
    if (Array.isArray(handled) && handled.includes(key)) return false;
    const next = [key, ...(Array.isArray(handled) ? handled : [])].slice(0, KEPT_HANDLED_SNOOZES);
    await AsyncStorage.setItem(HANDLED_SNOOZES_KEY, JSON.stringify(next));
  } catch {
    // Storage unavailable: snooze anyway (a repeat is rarer than a lost snooze).
  }
  return true;
}

/**
 * "Snooze 15 min" on a reminder alert, without opening the app: the alert leaves the notification centre, the snooze is
 * stored (Today lists it under Snoozed and the alarm pass re-arms it) and the same alert is scheduled again at once, so
 * it rings even when the routines have not been read yet in this launch. The re-armed alert keeps the reminder's id,
 * so the alarm pass replaces it instead of adding a second one.
 */
export async function snoozeFromNotification(response, now = new Date()) {
  const request = response?.notification?.request;
  const content = request?.content;
  const data = content?.data;
  const reminderId = data?.reminderId;
  if (reminderId == null || reminderId === "") return null;
  const until = new Date(now.getTime() + ACTION_SNOOZE_MINUTES * 60 * 1000);
  try {
    if (request?.identifier) await Notifications.dismissNotificationAsync?.(request.identifier);
  } catch {
    // Already gone from the notification centre.
  }
  try {
    // Required here, not at the top: the reminders store pulls in the whole alarm stack, which this routing module
    // (loaded at startup and by many tests) does not otherwise need.
    const useRemindersStore = require("@/store/remindersStore").default;
    await useRemindersStore.getState().snoozeReminder(String(reminderId), ACTION_SNOOZE_MINUTES);
  } catch (error) {
    console.warn("[notificationDeepLink] snooze could not be stored", error?.message);
  }
  try {
    await Notifications.scheduleNotificationAsync({
      identifier: String(reminderId),
      content: {
        title: content?.title ?? "",
        body: content?.body ?? undefined,
        data: { ...data, snoozedUntil: until.toISOString() },
        sound: true,
        ...(content?.categoryIdentifier ? { categoryIdentifier: content.categoryIdentifier } : data?.type ? { categoryIdentifier: data.type } : {}),
        ...(content?.interruptionLevel ? { interruptionLevel: content.interruptionLevel } : {}),
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes?.DATE ?? "date",
        date: until,
        ...(content?.interruptionLevel === "timeSensitive" ? { channelId: "urgent_reminders" } : { channelId: "default" }),
      },
    });
  } catch (error) {
    console.warn("[notificationDeepLink] snoozed alert could not be scheduled", error?.message);
  }
  markReminderOutcome(String(reminderId), REMINDER_OUTCOMES.SNOOZED, { at: now, snoozedUntil: until });
  return until;
}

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
  readyDestination = typeof destination === "string" ? destination : null;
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
    // A document was read: the waiting list in Medical history has one more row.
    if (type === "record_import_ready") queryClient.invalidateQueries({ queryKey: ["vet-record-imports"] });
  } catch {
    // A refresh is best effort.
  }
}

// One key per answer to one delivery: a snoozed alert rings again under the same identifier and must still be handled.
function responseKey(response) {
  const request = response?.notification?.request;
  const id = request?.identifier;
  if (!id) return null;
  return `${id}|${response?.notification?.date ?? ""}|${response?.actionIdentifier ?? ""}`;
}

const DEFAULT_ACTION = Notifications.DEFAULT_ACTION_IDENTIFIER ?? "expo.modules.notifications.actions.DEFAULT";

function deliver(response) {
  const request = response?.notification?.request;
  // Not a notification the person tapped: on Android an app opened by a link (the Google sign-in App Link) can surface a
  // "response" with no notification behind it. Opening the inbox for it would put the bell over onboarding.
  if (!request?.identifier) return;
  const key = responseKey(response);
  if (key) {
    if (delivered.has(key)) return; // the launch tap can arrive via both paths
    delivered.add(key);
  }
  const data = request?.content?.data;
  const action = response?.actionIdentifier;
  if (action === REMINDER_ACTIONS.SNOOZE) {
    // Snoozed from the alert: nothing to open. The bell row is recorded (read: the person answered it) and snoozed.
    try {
      recordReminderPush(response?.notification, { read: true });
    } catch {
      // best effort
    }
    Promise.resolve(claimSnooze(key ?? `${data?.reminderId}|${response?.notification?.date ?? ""}`))
      .then((first) => (first ? snoozeFromNotification(response) : null))
      .catch(() => {});
    return;
  }
  // A reminder push the person opened is listed in the bell too (read: they have just seen it).
  try {
    recordReminderPush(response?.notification, { read: true });
  } catch {
    // The bell row is best effort; the tap must still navigate.
  }
  // The screen a tap opens may still hold a list read before this change (5-minute staleTime): read it again.
  refreshForNotification(appQueryClient, data);
  const route =
    action && action !== DEFAULT_ACTION && LOG_ACTION_BY_BUTTON[action] && data?.reminderId != null
      ? reminderActionRoute(data, action)
      : pushTapRoute(data);
  if (!route) return;
  if (!navigationReady) pending = route;
  else if (!(readyDestination && OUTSIDE_APP.test(readyDestination))) navigate(route);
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
  readyDestination = null;
  delivered.clear();
}
