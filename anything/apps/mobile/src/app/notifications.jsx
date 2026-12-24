import React, { useEffect, useMemo, useState } from "react";
import { View, Text, ScrollView, ActivityIndicator, Alert, Linking } from "react-native";
// Network photos: cached, downsampled, retried (see RemoteImage).
import Image from "@/components/ui/RemoteImage";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  ArrowLeft,
  Bell,
  PawPrint,
  Megaphone,
  MapPin,
  Utensils,
  Target,
  ChevronRight,
  ShieldCheck,
  ShieldAlert,
  FileText,
  CalendarCheck,
  Dog,
  Footprints,
} from "lucide-react-native";
import { useGuardedRouter } from "@/hooks/useGuardedRouter";
import { goBackOr } from "@/utils/navigationBack";
import { serverNotificationRoute } from "@/utils/notificationDeepLink";
import { useTranslation } from "react-i18next";
import { ownerDisplayName } from "@/utils/ownerDisplayName";
import { parseFinderContact } from "@/utils/finderContact";
import { vetNoteAuthor } from "@/utils/sharingLabels";
import { groupLikeNotifications } from "@/utils/groupLikeNotifications";
import EmergencyContactActions from "@/components/Notifications/EmergencyContactActions";
import SwipeToDelete from "@/components/Notifications/SwipeToDelete";
import { COLORS } from "@/constants/colors";
import { TYPE, RADIUS, SPACING, MATERIALS, BLUR } from "@/constants/theme";
import { Card, PressableScale, GlassSurface, PawMark } from "@/components/ui";
import useSocialPetStore from "@/store/socialPetStore";
import {
  handleNotificationTap,
  getNotificationDisplayInfo,
} from "@/utils/handleNotificationTap";
import {
  useNotifications,
  useMarkNotificationsRead,
  useDeleteNotifications,
} from "@/hooks/useNotifications";
import { useAllCareAccessGrants } from "@/hooks/useCareAccessGrants";
import { useFollowRequests, useAnswerFollowRequest } from "@/hooks/useFollowRequests";
import { useRecentVetNotes } from "@/hooks/useRecentVetNotes";
import { useCurrentPet } from "@/hooks/usePetProfile";
import useActiveProviderStore from "@/store/activeProviderStore";
import { formatDisplayDate, formatDisplayTime } from "@/utils/canonicalDateTime";
import { formatLocalDate } from "@/utils/localeDateTime";
import { localCalendarDaysAgo } from "@/utils/relativeTime";
import { repairEpochIso } from "@/utils/epochMs";
import { localizeServerBody } from "@/utils/serverNotificationBody";
import { REPORT_NOTIFICATION_TYPES, reportNotificationDisplay } from "@/utils/reportNotifications";
import {
  canAddNoteFromRow,
  reminderRowStatusLine,
  reminderNoteRoute,
} from "@/utils/reminderBell";

// Opened from a push with no screen under it, "back" lands on the feed instead of doing nothing.
const HOME_ROUTE = "/(tabs)";
// A vet-authored note stays in the bell for this long, then ages out (there is no
// read-state store yet — see useRecentVetNotes). Keeps the signal fresh, not spammy.
const VET_NOTE_WINDOW_MS = 1000 * 60 * 60 * 24 * 14;

const FILTER_OPTIONS = [
  "All",
  "Requests",
  "Bookings",
  "Walks",
  "Feeding",
  "Paws",
  "Barks",
  "Training",
];

// The four booking-lifecycle notification types (0080). They share one deep-link
// target (the booking summary), one icon, and the "Bookings" filter chip.
const BOOKING_TYPES = new Set([
  "booking_requested",
  "booking_confirmed",
  "booking_declined",
  "booking_cancelled",
  // The business moved the booking to a new time (0174).
  "booking_rescheduled",
  // An unpaid booking's 30-minute payment hold ran out and the slot was released (0200).
  "booking_payment_expired",
  "booking_refunded",
]);

// Adoption-application lifecycle types (0086). The shelter moved the owner's application to
// under_review / approved / declined. They share one deep-link (the owner's Applications list),
// one icon, and a per-type localized title interpolating the dog's name from the JSON body.
const ADOPTION_TYPES = new Set([
  "adoption_under_review",
  "adoption_approved",
  "adoption_declined",
]);

// Walk-request lifecycle types (C1/0092). walk_request_accepted → the OWNER (deep-links to the
// created booking via subject_ref = booking id); walk_request_targeted / _broadcast / _taken → the
// WALKER (deep-links to the walker workspace via subject_ref = request id).
const WALK_REQUEST_TYPES = new Set([
  "walk_request_targeted",
  "walk_request_broadcast",
  "walk_request_accepted",
  "walk_request_taken",
]);

// An owner gave or ended this business's access to a dog's record (care_access_*). The server's body is already a
// sentence in the recipient's language; subject_ref is the PET id, never a post. The app has no provider record
// screen, so a tap only marks it read.
const CARE_ACCESS_TYPES = new Set([
  "care_access_granted",
  "care_access_revoked",
]);

// A vet accepted the owner's invite link and asks to see a record. The server's body is a ready sentence in the
// owner's language; there is no subject_ref. A tap opens Data access, where the owner answers.
const ACCESS_REQUEST_TYPE = "care_access_requested";
const DATA_ACCESS_ROUTE = "/(tabs)/more/data-access";
// Data access for one dog (?petId=), or the active dog's when the dog is unknown.
const dataAccessFor = (petId) =>
  petId != null ? { pathname: DATA_ACCESS_ROUTE, params: { petId: String(petId) } } : DATA_ACCESS_ROUTE;

// A business answered the owner's invitation to see a record: a ready sentence, and a tap opens Data access.
const SHARE_ANSWER_TYPES = new Set(["care_share_accepted", "care_share_declined"]);

// An owner invites one of my businesses to see a record. A ready sentence; subject_ref is the PROVIDER id. A tap opens
// that business's invitations.
const SHARE_OFFERED_TYPE = "care_share_offered";
const SHARE_OFFERS_ROUTE = "/business/share-offers";

// Map a pending care-access grant (a vet/business asking to see a pet's record)
// into the screen's item shape. Tagged _source:"access" so a tap routes to the
// Data Access trust screen where the owner can approve/deny. Owner-scoped by the
// route, reactive via React Query, so it survives restart and clears on decision.
// Map a vet-authored note into a bell item (Flow A awareness). Tagged
// _source:"vetNote" so a tap opens the Health tab where the Vet Record lives.
function mapVetNote(n, petName, t) {
  return {
    id: `vetnote-${n.id}`,
    _source: "vetNote",
    type: "vetNote",
    title: vetNoteAuthor(t, n), // vet_name is set for every note this maps (see the filter)
    // A note added through a record link says so: its author is not a vet the owner knows about.
    message: t(n.via_record_link ? "recordLink.noteBell" : "notifications.vetNoteBody", {
      pet: petName || t("common.yourPet"),
    }),
    timestamp: n.created_at,
    read: false,
  };
}

function mapAccessGrant(g, t) {
  return {
    id: `access-${g.id}`,
    _source: "access",
    type: "access",
    title: g.provider_name || t("notifications.accessProviderFallback"),
    message: t("notifications.accessRequestBody", {
      pet: g.pet_name || t("common.yourPet"),
    }),
    timestamp: g.created_at,
    read: false, // a pending request is always unread until acted on
    // The dog it is about: Data access lists requests for ONE dog, so the tap must say which
    // (it used to open the active dog's, "No pending requests", for a request about another dog).
    petId: g.pet_id ?? null,
  };
}

// Build the localized title/message for a booking-lifecycle notification (0080). The
// server stores a compact JSON body ({ service, provider, date, time }); we parse it and
// interpolate a per-type template in the RECIPIENT's language, formatting the date/time
// in-locale. If the payload is missing/unparseable we fall back to a generic per-type
// title. TITLE = the interpolated lifecycle line; MESSAGE = a "tap to view" hint.
function bookingDisplay(n, t) {
  let payload = null;
  try {
    payload = n.body ? JSON.parse(n.body) : null;
  } catch (e) {
    payload = null;
  }
  if (!payload) {
    return {
      title: t(`notifications.${n.type}Fallback`),
      message: bookingHintFor(n.type, null, t),
    };
  }
  // F2: force 24h — the app is 24h under es-AR/en-GB (A-34). formatDisplayTime's
  // default honors the DEVICE clock preference (12h on a US-region sim), which
  // leaked AM/PM into booking notifications; pass hour12=false explicitly.
  const when = [formatDisplayDate(payload.date), formatDisplayTime(payload.time, false)]
    .filter(Boolean)
    .join(" · ");
  const title = t(`notifications.${n.type}`, {
    service: payload.service || t("notifications.bookingServiceFallback"),
    provider: payload.provider || t("notifications.bookingProviderFallback"),
    date: when,
  });
  return { title, message: bookingHintFor(n.type, payload, t) };
}

// A new or confirmed booking OFFERS to share the pet's health record with that business. It is only an offer: tapping
// opens the booking, where the owner chooses what to share and for how long. Nothing is shared automatically.
function bookingHintFor(type, payload, t) {
  if (type !== "booking_requested" && type !== "booking_confirmed") return t("notifications.bookingHint");
  return t("notifications.bookingShareHint", {
    pet: payload?.pet || t("dataAccess.yourPet"),
    provider: payload?.provider || t("notifications.bookingProviderFallback"),
  });
}

// Build the localized title/message for an adoption-application notification (0086). The server
// stores a compact JSON body ({ dog }); parse it and interpolate a per-type template in the
// RECIPIENT's language. TITLE = the lifecycle line; MESSAGE = a "tap to view" hint.
function adoptionDisplay(n, t) {
  let payload = null;
  try {
    payload = n.body ? JSON.parse(n.body) : null;
  } catch (e) {
    payload = null;
  }
  const dog = payload?.dog || t("notifications.adoptionDogFallback");
  return {
    title: t(`notifications.${n.type}`, { dog }),
    message: t("notifications.adoptionHint"),
  };
}

// Build the localized title/message for a walk-request notification (C1). walk_request_accepted
// carries the booking JSON body ({ service, provider, date, time }); the others carry { when_type,
// note } and use their per-type fallback line.
function walkRequestDisplay(n, t) {
  let payload = null;
  try {
    payload = n.body ? JSON.parse(n.body) : null;
  } catch (e) {
    payload = null;
  }
  if (n.type === "walk_request_accepted") {
    return {
      title: t("notifications.walk_request_accepted", {
        provider: payload?.provider || t("notifications.bookingProviderFallback"),
      }),
      message: t("notifications.bookingHint"),
    };
  }
  return {
    title: t(`notifications.${n.type}Fallback`),
    message: t("notifications.walkRequestHint"),
  };
}

// Build the localized title/message for a weekly-digest notification (E11). The server stores a
// compact JSON body ({ pet, walks, ring_days, streak, state }); parse it and render an honest per-state
// line in the recipient's language — a quiet/empty week is warm, never a shame frame.
function weeklyDigestDisplay(n, t) {
  let payload = null;
  try {
    payload = n.body ? JSON.parse(n.body) : null;
  } catch {
    payload = null;
  }
  const name = payload?.pet || t("notifications.weeklyDigestPetFallback");
  const state = payload?.state || "rich";
  const title = t("notifications.weeklyDigestTitle", { name });
  let message;
  if (state === "empty") message = t("notifications.weeklyDigestEmpty", { name });
  else if (state === "quiet") message = t("notifications.weeklyDigestQuiet", { name });
  else
    message = t("notifications.weeklyDigestRich", {
      name,
      walks: payload?.walks ?? 0,
      ring: payload?.ring_days ?? 0,
    });
  return { title, message };
}

// Build the localized title/message for a win-back notification (E12). The server stores a compact JSON
// body ({ hook, pet, friend, milestone_kind, in_days }); parse it and render a WARM per-hook line in the
// recipient's language — a lapsed owner is never guilt-tripped.
function winbackDisplay(n, t) {
  let payload = null;
  try {
    payload = n.body ? JSON.parse(n.body) : null;
  } catch {
    payload = null;
  }
  const name = payload?.pet || t("notifications.winbackPetFallback");
  const title = t("notifications.winbackTitle", { name });
  const hook = payload?.hook || "memory";
  let message;
  if (hook === "milestone" && payload?.milestone_kind === "birthday")
    message = t("notifications.winbackBirthday", { name, days: payload?.in_days ?? 0 });
  else if (hook === "milestone")
    message = t("notifications.winbackGotcha", { name, days: payload?.in_days ?? 0 });
  else if (hook === "friend" && payload?.friend)
    message = t("notifications.winbackFriend", { name, friend: payload.friend });
  else message = t("notifications.winbackMemory", { name });
  return { title, message };
}

// "Someone found your pet" — a finder wrote from the public tag page (emergency_contact). There is no actor, so it
// must never take the generic "Pet parent" title. finder_contact (0146) carries the pet's name and what the finder
// left; older rows only have the plain-text body.
function mapEmergencyNotification(n, t) {
  const finder = parseFinderContact(n.finder_contact);
  let message = finder?.message;
  if (!message && (finder?.phone || finder?.email)) message = t("notifications.emergencyNoMessage");
  if (!message) message = n.body || t("notifications.emergencyEmptyBody");
  return {
    id: `db-${n.id}`,
    _source: "db",
    _dbId: n.id,
    type: n.type,
    title: finder?.petName
      ? t("notifications.emergencyTitle", { name: finder.petName })
      : t("notifications.emergencyTitleFallback"),
    message,
    finder,
    isEmergency: true,
    timestamp: n.created_at,
    read: !!n.read_at,
    avatar: null,
    relatedBookingId: null,
    relatedPetId: null,
    relatedPostId: null,
  };
}

// Map a DB social notification (ticket 2.26) into the screen's item shape, tagged
// _source:"db" so tap-through + mark-read use the API path (reminders use the store).
// Booking-lifecycle types (0080) branch to a localized, deep-linkable booking item.
// paw / bark / follow render from localized copy (the server's body is English-only).
const LOCALIZED_TYPES = new Set(["paw", "bark", "follow", "follow_request", "follow_accepted"]);
// Private accounts (0192): a pending follow request is shown live at the top of the bell with Accept / Decline (from
// /api/follow-requests), so its "asked to follow" row is not listed a second time. "Accepted your request" opens the dog.
const FOLLOW_REQUEST_TYPE = "follow_request";
const PET_SUBJECT_TYPES = new Set(["follow", "follow_accepted"]);
// App-sent notifications with no person behind them: a fixed title instead of the "Pet parent" fallback name.
function systemTitleFor(n, t) {
  if (n.type === "food_recall") return t("notifications.foodRecallTitle");
  if (n.type === "lost_alert") {
    return n.body === "New sighting reported for your lost pet" || n.body === t("notifications.lostSightingBody")
      ? t("notifications.lostSightingTitle")
      : t("notifications.lostAlertTitle");
  }
  return null;
}
// E6/E7 engagement notifications — rendered from localized copy (EN+ES), not the server's body string.
const ENGAGEMENT_TYPES = new Set(["welcome", "pack_invite", "pack_accepted", "boop"]);
// BN2 business (provider-facing) notifications — rendered from localized copy (EN+ES) via the
// bizNotifBell.* keys, NOT the server's JSON body (which the client localizes). A provider/staff
// account sees these in its bell.
const BUSINESS_TYPES = new Set([
  "biz_booking",
  "biz_booking_change",
  "biz_order",
  "biz_message",
  "biz_adoption_application",
  "biz_review",
  "biz_payout",
  "biz_post_engagement",
  "biz_follow",
  "care_plan_answered",
]);
function mapDbNotification(n, t) {
  if (n.type === "emergency_contact") return mapEmergencyNotification(n, t);
  if (n.type === ACCESS_REQUEST_TYPE) {
    return {
      id: `db-${n.id}`,
      _source: "db",
      _dbId: n.id,
      type: n.type,
      title: t("notifications.care_access_requestedTitle"),
      message: n.body || t("notifications.care_access_requestedFallback"),
      opensDataAccess: true,
      timestamp: n.created_at,
      read: !!n.read_at,
      avatar: n.actor_avatar || null,
      relatedBookingId: null,
      relatedPetId: null,
      relatedPostId: null,
    };
  }
  if (SHARE_ANSWER_TYPES.has(n.type) || n.type === SHARE_OFFERED_TYPE) {
    const offered = n.type === SHARE_OFFERED_TYPE;
    return {
      id: `db-${n.id}`,
      _source: "db",
      _dbId: n.id,
      type: n.type,
      title: t(`notifications.${n.type}Title`),
      message: n.body || t(`notifications.${n.type}Fallback`),
      opensDataAccess: !offered,
      opensShareOffersFor: offered ? n.subject_ref : null,
      timestamp: n.created_at,
      read: !!n.read_at,
      avatar: n.actor_avatar || null,
      relatedBookingId: null,
      relatedPetId: null,
      relatedPostId: null,
    };
  }
  // A document the owner sent us was read and is waiting to be checked (0220).
  if (n.type === "record_import_ready") {
    return {
      id: `db-${n.id}`,
      _source: "db",
      _dbId: n.id,
      type: n.type,
      title: t("notifications.record_import_readyTitle"),
      message: n.body || t("notifications.record_import_readyFallback"),
      opensRoute: serverNotificationRoute(n.type, n.subject_ref),
      timestamp: n.created_at,
      read: !!n.read_at,
      avatar: n.actor_avatar || null,
      relatedBookingId: null,
      relatedPetId: null,
      relatedPostId: null,
    };
  }
  if (n.type === "care_plan_sent") {
    return {
      id: `db-${n.id}`,
      _source: "db",
      _dbId: n.id,
      type: n.type,
      title: t("notifications.care_plan_sentTitle"),
      message: n.body || t("notifications.care_plan_sentFallback"),
      opensRoute: serverNotificationRoute(n.type, n.subject_ref),
      timestamp: n.created_at,
      read: !!n.read_at,
      avatar: n.actor_avatar || null,
      relatedBookingId: null,
      relatedPetId: null,
      relatedPostId: null,
    };
  }
  if (CARE_ACCESS_TYPES.has(n.type)) {
    return {
      id: `db-${n.id}`,
      _source: "db",
      _dbId: n.id,
      type: n.type,
      title: t(`notifications.${n.type}Title`),
      message: n.body || t(`notifications.${n.type}Fallback`),
      staysOnScreen: true,
      timestamp: n.created_at,
      read: !!n.read_at,
      avatar: n.actor_avatar || null,
      relatedBookingId: null,
      relatedPetId: null,
      relatedPostId: null,
    };
  }
  if (WALK_REQUEST_TYPES.has(n.type)) {
    const { title, message } = walkRequestDisplay(n, t);
    const accepted = n.type === "walk_request_accepted";
    return {
      id: `db-${n.id}`,
      _source: "db",
      _dbId: n.id,
      type: n.type,
      title,
      message,
      timestamp: n.created_at,
      read: !!n.read_at,
      avatar: null,
      // accepted → subject_ref is the booking id (owner opens the booking); the walker-facing
      // types → subject_ref is the request id (walker opens their workspace).
      relatedBookingId: accepted ? n.subject_ref : null,
      relatedWalkRequestId: accepted ? null : n.subject_ref,
      relatedPetId: null,
      relatedPostId: null,
    };
  }
  if (BOOKING_TYPES.has(n.type)) {
    const { title, message } = bookingDisplay(n, t);
    return {
      id: `db-${n.id}`,
      _source: "db",
      _dbId: n.id,
      type: n.type,
      title,
      message,
      timestamp: n.created_at,
      read: !!n.read_at,
      avatar: null,
      // subject_ref = the appointment id → deep-link to the booking summary.
      relatedBookingId: n.subject_ref,
      relatedPetId: null,
      relatedPostId: null,
    };
  }
  if (ADOPTION_TYPES.has(n.type)) {
    const { title, message } = adoptionDisplay(n, t);
    return {
      id: `db-${n.id}`,
      _source: "db",
      _dbId: n.id,
      type: n.type,
      title,
      message,
      timestamp: n.created_at,
      read: !!n.read_at,
      avatar: null,
      // subject_ref = the application id → deep-link to the owner's Applications list.
      relatedApplicationId: n.subject_ref,
      relatedBookingId: null,
      relatedPetId: null,
      relatedPostId: null,
    };
  }
  if (n.type === "weekly_digest") {
    const { title, message } = weeklyDigestDisplay(n, t);
    return {
      id: `db-${n.id}`,
      _source: "db",
      _dbId: n.id,
      type: n.type,
      title,
      message,
      timestamp: n.created_at,
      read: !!n.read_at,
      avatar: null,
      relatedWeeklyDigest: true, // tap → the "Rex's Week" screen
      relatedBookingId: null,
      relatedPetId: null,
      relatedPostId: null,
    };
  }
  if (n.type === "winback") {
    const { title, message } = winbackDisplay(n, t);
    return {
      id: `db-${n.id}`,
      _source: "db",
      _dbId: n.id,
      type: n.type,
      title,
      message,
      timestamp: n.created_at,
      read: !!n.read_at,
      avatar: null,
      relatedWelcomeBack: true, // tap → the "Welcome back" screen
      relatedBookingId: null,
      relatedPetId: null,
      relatedPostId: null,
    };
  }
  if (BUSINESS_TYPES.has(n.type)) {
    return {
      id: `db-${n.id}`,
      _source: "db",
      _dbId: n.id,
      type: n.type,
      title: t(`bizNotifBell.${n.type}`),
      message: t(`bizNotifBell.${n.type}Message`),
      timestamp: n.created_at,
      read: !!n.read_at,
      avatar: n.actor_avatar || null,
      // subject_ref meaning varies by type (booking/thread/application/post/provider id): the bell renders the
      // localized headline, marks read and opens the thing itself (that booking, that chat, that post) when the app has
      // a screen for it. The JSON body carries the business id a post needs.
      opensRoute: serverNotificationRoute(n.type, n.subject_ref, { body: n.body }),
      relatedBookingId: null,
      relatedPetId: null,
      relatedPostId: null,
    };
  }
  if (REPORT_NOTIFICATION_TYPES.has(n.type)) {
    const { title, message, route, externalUrl, staysOnScreen } = reportNotificationDisplay(n, t);
    return {
      id: `db-${n.id}`,
      _source: "db",
      _dbId: n.id,
      type: n.type,
      title,
      message,
      opensRoute: route || null,
      externalUrl: externalUrl || null,
      staysOnScreen: !!staysOnScreen,
      timestamp: n.created_at,
      read: !!n.read_at,
      avatar: null,
      relatedBookingId: null,
      relatedPetId: null,
      relatedPostId: null,
    };
  }
  // 3+ paws on the same post (groupLikeNotifications): one row naming the first two and how many
  // more, instead of a long run of "X pawed your post" / "Y pawed your post" / ...
  if (n.type === "paw" && Array.isArray(n._pawGroupActors) && n._pawGroupActors.length >= 3) {
    const names = n._pawGroupActors.map((username) => ownerDisplayName(username, t));
    return {
      id: `db-${n.id}`,
      _source: "db",
      _dbId: n._pawGroupIds,
      type: n.type,
      title: t("notifications.pawGroupTitle", {
        first: names[0],
        second: names[1],
        count: names.length - 2,
      }),
      message: t("notifications.type_paw"),
      timestamp: n.created_at,
      read: !!n.read_at,
      avatar: n.actor_avatar || null,
      opensRoute: serverNotificationRoute(n.type, n.subject_ref, { petId: n.subject_pet_id }),
      relatedPetId: null,
      relatedPostId: n.subject_ref,
    };
  }
  const isEngagement = ENGAGEMENT_TYPES.has(n.type);
  // A row with nobody behind it (no actor name) never takes the "Pet parent" fallback as its title.
  const systemTitle = systemTitleFor(n, t);
  return {
    id: `db-${n.id}`,
    _source: "db",
    _dbId: n.id,
    type: n.type,
    title:
      n.type === "welcome"
        ? t("notifications.welcomeTitle")
        : systemTitle ||
          (n.has_actor === false ? t("notifications.systemTitle") : ownerDisplayName(n.actor_username, t)),
    message: isEngagement
      ? t(`notifications.${n.type}`)
      : LOCALIZED_TYPES.has(n.type)
        ? t(`notifications.type_${n.type}`)
        : localizeServerBody(n, t),
    timestamp: n.created_at,
    read: !!n.read_at,
    avatar: n.actor_avatar || null,
    // Every type opens what it is about (utils/notificationDeepLink): a paw / bark / welcome paw opens THAT post on its
    // dog's profile (subject_pet_id = the post's dog, null once the post is gone), a follow opens the other dog.
    opensRoute: serverNotificationRoute(n.type, n.subject_ref, { petId: n.subject_pet_id }),
    relatedPetId: PET_SUBJECT_TYPES.has(n.type) ? n.subject_ref : null,
    relatedPostId: PET_SUBJECT_TYPES.has(n.type) ? null : n.subject_ref,
  };
}

// A per-type accent color, shared by the row's icon glyph and (new) the circle it sits in — so a
// booking, an adoption update, a walk request and a social paw/bark read apart in the list instead
// of every row showing the same peach circle.
function notificationAccentColor(type) {
  if (BOOKING_TYPES.has(type)) return COLORS.sageDark;
  if (ADOPTION_TYPES.has(type)) return COLORS.coral;
  if (WALK_REQUEST_TYPES.has(type)) return COLORS.coral;
  if (type === "weekly_digest") return COLORS.coral;
  if (type === "winback") return COLORS.coral;
  switch (type) {
    case "emergency_contact":
    case "report_received":
      return COLORS.coral;
    case "report_resolved":
      return COLORS.sageDark;
    case "content_removed":
      return COLORS.mutedBrown;
    case "walk":
      return COLORS.sage;
    case "feeding":
      return COLORS.coral;
    case "paw":
      return COLORS.coral;
    case "bark":
      return COLORS.terracotta;
    case "training":
      return COLORS.sageDark;
    case "access":
    case "care_access_granted":
    case ACCESS_REQUEST_TYPE:
    case "care_share_accepted":
    case SHARE_OFFERED_TYPE:
      return COLORS.sageDark;
    case "care_share_declined":
    case "care_access_revoked":
      return COLORS.mutedBrown;
    case "vetNote":
      return COLORS.terracotta;
    default:
      return COLORS.mutedBrown;
  }
}

const NotificationIcon = ({ type }) => {
  const color = notificationAccentColor(type);
  if (BOOKING_TYPES.has(type)) {
    return <CalendarCheck size={18} color={color} />;
  }
  if (ADOPTION_TYPES.has(type)) {
    return <Dog size={18} color={color} />;
  }
  if (WALK_REQUEST_TYPES.has(type)) {
    return <Footprints size={18} color={color} />;
  }
  if (type === "weekly_digest") {
    return <CalendarCheck size={18} color={color} />;
  }
  if (type === "winback") {
    return <PawPrint size={18} color={color} fill={color} />;
  }
  switch (type) {
    case "emergency_contact":
    case "report_received":
      return <ShieldAlert size={18} color={color} />;
    case "report_resolved":
      return <ShieldCheck size={18} color={color} />;
    case "content_removed":
      return <ShieldAlert size={18} color={color} />;
    case "walk":
      return <MapPin size={18} color={color} />;
    case "feeding":
      return <Utensils size={18} color={color} />;
    case "paw":
      return <PawPrint size={18} color={color} fill={color} />;
    case "bark":
      return <Megaphone size={18} color={color} />;
    case "training":
      return <Target size={18} color={color} />;
    case "access":
    case "care_access_granted":
    case ACCESS_REQUEST_TYPE:
    case "care_share_accepted":
    case SHARE_OFFERED_TYPE:
      return <ShieldCheck size={18} color={color} />;
    case "care_share_declined":
    case "care_access_revoked":
      return <ShieldCheck size={18} color={color} />;
    case "vetNote":
      return <FileText size={18} color={color} />;
    default:
      return <Bell size={18} color={color} />;
  }
};

const formatTimestamp = (timestamp, t) => {
  const now = new Date();
  const then = new Date(timestamp);
  const diffMs = now - then;
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = localCalendarDaysAgo(then, now); // calendar days past the first 24 h

  if (diffMins < 1) return t("notifications.justNow");
  if (diffMins < 60) return t("notifications.minutesAgo", { n: diffMins });
  if (diffHours < 24) return t("notifications.hoursAgo", { n: diffHours });
  if (diffDays === 1) return t("notifications.yesterday");
  if (diffDays < 7) return t("notifications.daysAgo", { n: diffDays });
  return formatLocalDate(then, { day: "numeric", month: "numeric", year: "numeric" });
};

// Filter ids stay English (they key the filtering logic); every chip label is localized.
const FILTER_LABEL_KEYS = {
  All: "notifications.filterAll",
  Requests: "notifications.filterRequests",
  Bookings: "notifications.filterBookings",
  Walks: "notifications.filterWalks",
  Feeding: "notifications.filterFeeding",
  Paws: "notifications.filterPaws",
  Barks: "notifications.filterBarks",
  Training: "notifications.filterTraining",
};
function filterLabel(filter, t) {
  const key = FILTER_LABEL_KEYS[filter];
  return key ? t(key) : filter;
}

export default function NotificationsScreen() {
  const insets = useSafeAreaInsets();
  const router = useGuardedRouter();
  const { t } = useTranslation();
  const [selectedFilter, setSelectedFilter] = useState("All");

  // Reminder notifications live in the local store (generated by the reminder engine);
  // social notifications come from the API. The bell merges BOTH (ticket 2.26).
  const storeNotifications = useSocialPetStore((state) => state.notifications);
  const markNotificationRead = useSocialPetStore(
    (state) => state.markNotificationRead,
  );
  const markAllNotificationsRead = useSocialPetStore(
    (state) => state.markAllNotificationsRead,
  );
  const removeNotification = useSocialPetStore((state) => state.removeNotification);
  const dismissBellRow = useSocialPetStore((state) => state.dismissBellRow);
  const dismissedBellIds = useSocialPetStore((state) => state.dismissedBellIds);

  const {
    data: dbNotifications,
    isLoading: dbLoading,
    isError: dbError,
    refetch: refetchDb,
  } = useNotifications();
  const markRead = useMarkNotificationsRead();
  const deleteNotifications = useDeleteNotifications();
  const { data: followRequests, isLoading: followRequestsLoading } = useFollowRequests();
  const answerFollowRequest = useAnswerFollowRequest();
  const pendingFollowRequests = followRequests || [];
  const setActiveProvider = useActiveProviderStore((s) => s.setActiveProviderId);

  // Pending care-access requests (a vet/business asking to see a pet's records)
  // are owner-scoped grants, not social notifications — they'd otherwise only be
  // visible if the owner manually opened More → Data Access. Surface them in the
  // bell so a request the owner would want to approve/deny is impossible to miss.
  const { data: careGrants, isLoading: careGrantsLoading } = useAllCareAccessGrants();

  // Vet-note awareness (Flow A): when a vet adds a note to the current pet's
  // record, surface it in the bell so the owner isn't left to discover it inside a
  // collapsed Vet Record section. Scoped to the current pet (the notes API is
  // per-pet) and bounded by recency so it ages out without a read-state store.
  const { data: currentPet } = useCurrentPet();
  const { data: vetNotes, isLoading: vetNotesLoading } = useRecentVetNotes(currentPet?.id);

  // Merge: local reminder notifications (those with a reminderId) + the real social
  // notifications from the API + pending care-access requests + recent vet notes,
  // newest first. No mock data.
  // A row captured on iOS before the seconds fix (utils/epochMs) shows its real time, not 1970.
  // Memoized: dbNotifications/storeNotifications keep the same array reference across a poll that found
  // nothing new (react-query's structural sharing), so this skips groupLikeNotifications' grouping pass
  // (the heaviest step here) on every unchanged poll tick instead of only on an actual data change.
  const reminderNotifs = useMemo(
    () =>
      (storeNotifications || [])
        .filter((n) => n.reminderId)
        .map((n) => ({ ...n, timestamp: repairEpochIso(n.timestamp) })),
    [storeNotifications],
  );
  const socialNotifs = useMemo(
    () =>
      groupLikeNotifications(dbNotifications || [])
        .filter((n) => n.type !== FOLLOW_REQUEST_TYPE)
        .map((n) => mapDbNotification(n, t)),
    [dbNotifications, t],
  );
  // An "asked to follow" row whose request is no longer pending (answered here, elsewhere, or withdrawn) is marked read,
  // so the bell badge never counts a row this screen does not list.
  const staleFollowRequestIds = followRequests
    ? (dbNotifications || [])
        .filter(
          (n) =>
            n.type === FOLLOW_REQUEST_TYPE &&
            !n.read_at &&
            !pendingFollowRequests.some((r) => String(r.requester_pet_id) === String(n.subject_ref)),
        )
        .map((n) => n.id)
    : [];
  const staleKey = staleFollowRequestIds.join(",");
  useEffect(() => {
    if (staleKey) markRead.mutate({ ids: staleKey.split(",").map(Number) });
    // markRead is a stable mutation object; re-run only when the set of stale rows changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staleKey]);
  const showFollowRequests =
    pendingFollowRequests.length > 0 && (selectedFilter === "All" || selectedFilter === "Requests");
  const answerRequest = (request, action) => {
    answerFollowRequest.mutate(
      { id: request.id, action },
      { onError: () => Alert.alert(t("common.error"), t("notifications.followRequestError")) },
    );
  };
  const pendingGrants = (careGrants || []).filter((g) => g.status === "pending");
  const accessNotifs = pendingGrants.map((g) => mapAccessGrant(g, t));
  const pendingPetIds = [...new Set(pendingGrants.map((g) => g.pet_id).filter((id) => id != null))];
  const singlePendingPetId = pendingPetIds.length === 1 ? pendingPetIds[0] : null;
  const nowMs = Date.now();
  const vetNoteNotifs = (vetNotes || [])
    .filter(
      (n) =>
        n.vet_name &&
        n.created_at &&
        nowMs - new Date(n.created_at).getTime() < VET_NOTE_WINDOW_MS,
    )
    .map((n) => mapVetNote(n, currentPet?.name, t));
  // Rows swiped away that only this phone can hide (vet notes, access requests) stay hidden.
  const hidden = new Set(dismissedBellIds || []);
  const merged = [
    ...accessNotifs,
    ...vetNoteNotifs,
    ...socialNotifs,
    ...reminderNotifs,
  ]
    .filter((n) => !hidden.has(n.id))
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

  // A grouped paw row (groupLikeNotifications) carries every underlying id in `_dbId`; a plain row
  // carries just one.
  const dbIds = (notif) => (Array.isArray(notif._dbId) ? notif._dbId : [notif._dbId]);

  // Swipe-left (or the screen reader's "Delete" action): a server notification is deleted for good, a local
  // reminder row leaves the phone's list, and a row built from other data (vet note, access request) is hidden here.
  // The row leaves at once; if the server refuses, it comes back and the person is told.
  const deleteRow = (notif) => {
    if (notif._source === "db" && notif._dbId != null) {
      deleteNotifications.mutate(
        { ids: dbIds(notif) },
        { onError: () => Alert.alert(t("common.error"), t("notifications.deleteError")) },
      );
    } else if (notif.reminderId) {
      removeNotification?.(notif.id);
    } else {
      dismissBellRow?.(notif.id);
    }
  };

  // Filter notifications
  const filteredNotifications = merged.filter((notif) => {
    if (selectedFilter === "All") return true;
    if (selectedFilter === "Bookings") return BOOKING_TYPES.has(notif.type);
    // Walk requests (a walker's incoming requests, an owner's accepted one) are walks too (R3-5-08).
    if (selectedFilter === "Walks" && WALK_REQUEST_TYPES.has(notif.type)) return true;
    const typeMap = {
      Requests: "access",
      Walks: "walk",
      Feeding: "feeding",
      Paws: "paw",
      Barks: "bark",
      Training: "training",
    };
    if (selectedFilter === "Requests" && notif.type === ACCESS_REQUEST_TYPE) return true;
    return notif.type === typeMap[selectedFilter];
  });

  const handleNotifTap = (notif) => {
    if (notif._source === "access") {
      // Take the owner to the trust screen to approve/deny the request, for the dog it is about.
      router.push(dataAccessFor(notif.petId));
      return;
    }

    if (notif._source === "vetNote") {
      // Open the Health tab where the Vet Record (and the new note) lives.
      router.push("/(tabs)/health");
      return;
    }

    if (notif._source === "db") {
      if (!notif.read) markRead.mutate({ ids: dbIds(notif) });
      // Everything about a finder, or a change of record access, is on the card itself: stay here.
      // A moderator's "new report" row opens the moderation console in the browser.
      if (notif.externalUrl) {
        Linking.openURL(notif.externalUrl).catch(() => {});
        return;
      }
      if (notif.isEmergency || notif.staysOnScreen) return;
      if (notif.opensDataAccess) {
        // The server's request row names no dog: when every pending request is about one dog, open that one.
        router.push(dataAccessFor(notif.type === ACCESS_REQUEST_TYPE ? singlePendingPetId : null));
        return;
      }
      if (notif.opensShareOffersFor != null) {
        setActiveProvider(notif.opensShareOffersFor);
        router.push(SHARE_OFFERS_ROUTE);
        return;
      }
      if (notif.opensRoute) {
        router.push(notif.opensRoute);
        return;
      }
      if (notif.relatedBookingId) {
        // Booking lifecycle → open the booking summary (id = appointment id).
        router.push({
          pathname: "/service/booking-summary",
          params: { id: String(notif.relatedBookingId) },
        });
      } else if (notif.relatedApplicationId) {
        // Adoption lifecycle → open the owner's Applications list.
        router.push({
          pathname: "/service/adoption",
          params: { tab: "applications" },
        });
      } else if (notif.relatedWalkRequestId) {
        // Walk request (walker-facing) → open the walker workspace's incoming list.
        router.push("/walker-walks");
      } else if (notif.relatedWeeklyDigest) {
        // Weekly digest (E11) → open the "Rex's Week" screen.
        router.push("/weekly-digest");
      } else if (notif.relatedWelcomeBack) {
        // Win-back (E12) → open the "Welcome back" screen.
        router.push("/welcome-back");
      } else if (notif.relatedPetId) {
        router.push({
          pathname: "/pet-profile",
          params: { petId: String(notif.relatedPetId) },
        });
      } else {
        goBackOr(router, HOME_ROUTE); // nothing of its own to open: back to where the person came from
      }
      return;
    }

    // Reminder notification (local store).
    if (!notif.read) {
      markNotificationRead(notif.id);
    }
    if (notif.reminderId) {
      handleNotificationTap(notif);
    } else if (notif.relatedWalkId) {
      goBackOr(router, HOME_ROUTE);
    }
  };

  const handleMarkAllRead = () => {
    markAllNotificationsRead(); // local reminder notifications
    markRead.mutate({ all: true }); // real social notifications
  };

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.cream }}>
      {/* Header */}
      <GlassSurface
        intensity={BLUR.thick}
        style={{ borderBottomWidth: 1, borderColor: MATERIALS.glassBorder }}
        contentStyle={{
          paddingTop: insets.top + 6,
          paddingHorizontal: SPACING.xl,
          paddingBottom: SPACING.md,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <PressableScale testID="notifications-back" accessibilityLabel={t("common.back")} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }} onPress={() => goBackOr(router, HOME_ROUTE)} accessibilityRole="button">
            <ArrowLeft size={22} color={COLORS.mutedBrown} />
          </PressableScale>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.6}
            style={[TYPE.headline, { color: COLORS.warmBrown, flex: 1, textAlign: "center", marginHorizontal: SPACING.sm }]}
          >
            {t("notifications.title")}
          </Text>
          <PressableScale onPress={handleMarkAllRead} accessibilityRole="button" style={{ flexShrink: 1, maxWidth: "45%" }}>
            <Text style={[TYPE.subhead, { fontWeight: "700", color: COLORS.coral, textAlign: "right" }]}>
              {t("notifications.markAllRead")}
            </Text>
          </PressableScale>
        </View>
      </GlassSurface>

      {/* Filter chips. The row must never be squeezed: with a long list below, a default ScrollView
          shrinks and cuts the pill labels in half (flexShrink: 0 here, flex: 1 on the list). Pills are
          sized by their text, so longer Spanish labels and larger Dynamic Type just make them bigger. */}
      <ScrollView
        testID="notifications-filters"
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{
          alignItems: "center",
          paddingHorizontal: SPACING.xl,
          paddingVertical: SPACING.lg,
          gap: SPACING.sm,
        }}
        style={{
          flexGrow: 0,
          flexShrink: 0,
          borderBottomWidth: 1,
          borderBottomColor: MATERIALS.hairline,
          backgroundColor: COLORS.card,
        }}
      >
        {FILTER_OPTIONS.map((filter) => {
          const isSelected = selectedFilter === filter;
          return (
            <PressableScale
              key={filter}
              testID={`notifications-filter-${filter}`}
              onPress={() => setSelectedFilter(filter)}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              style={{
                minHeight: 36,
                flexShrink: 0,
                alignItems: "center",
                justifyContent: "center",
                paddingHorizontal: SPACING.lg,
                paddingVertical: SPACING.sm,
                borderRadius: RADIUS.chip,
                backgroundColor: isSelected ? COLORS.coral : MATERIALS.surfaceSunken,
                borderWidth: 1,
                borderColor: isSelected ? COLORS.coral : MATERIALS.hairline,
              }}
            >
              <Text
                style={[
                  TYPE.subhead,
                  { fontWeight: "700", color: isSelected ? "#FFF" : COLORS.mutedBrown },
                ]}
              >
                {filterLabel(filter, t)}
              </Text>
            </PressableScale>
          );
        })}
      </ScrollView>

      {/* Notifications list */}
      <ScrollView
        testID="notifications-list"
        style={{ flex: 1 }}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
      >
        {showFollowRequests ? (
          <View testID="follow-requests" style={{ marginHorizontal: SPACING.lg, marginTop: SPACING.md, gap: SPACING.sm }}>
            <Text style={[TYPE.subhead, { fontWeight: "800", color: COLORS.warmBrown }]}>
              {t("notifications.followRequestsTitle")}
            </Text>
            {pendingFollowRequests.map((r) => (
              <Card
                key={`follow-request-${r.id}`}
                level="sm"
                radius={RADIUS.card}
                color={COLORS.sand}
                borderColor={COLORS.coral}
                style={{ padding: SPACING.lg }}
              >
                <PressableScale
                  testID={`follow-request-open-${r.id}`}
                  accessibilityRole="button"
                  onPress={() =>
                    router.push({ pathname: "/pet-profile", params: { petId: String(r.requester_pet_id) } })
                  }
                  style={{ flexDirection: "row", alignItems: "center", gap: SPACING.md }}
                >
                  {r.requester_pet_avatar ? (
                    <Image
                      source={{ uri: r.requester_pet_avatar }}
                      style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 2, borderColor: COLORS.coral }}
                    />
                  ) : (
                    <View
                      style={{
                        width: 44,
                        height: 44,
                        borderRadius: 22,
                        backgroundColor: COLORS.peach,
                        justifyContent: "center",
                        alignItems: "center",
                      }}
                    >
                      <PawMark size={20} color={COLORS.coral} />
                    </View>
                  )}
                  <View style={{ flex: 1 }}>
                    <Text style={[TYPE.callout, { fontWeight: "700", color: COLORS.warmBrown }]} numberOfLines={1}>
                      {r.requester_name || r.requester_pet_name}
                    </Text>
                    <Text style={[TYPE.subhead, { color: COLORS.mutedBrown }]}>
                      {t("notifications.followRequestBody", { pet: r.requester_pet_name, target: r.target_pet_name })}
                    </Text>
                  </View>
                </PressableScale>
                <View style={{ flexDirection: "row", gap: SPACING.sm, marginTop: SPACING.md }}>
                  <PressableScale
                    testID={`follow-request-accept-${r.id}`}
                    accessibilityRole="button"
                    onPress={() => answerRequest(r, "accept")}
                    style={{
                      flex: 1,
                      minHeight: 44,
                      justifyContent: "center",
                      alignItems: "center",
                      borderRadius: RADIUS.control,
                      backgroundColor: COLORS.coral,
                    }}
                  >
                    <Text style={[TYPE.callout, { fontWeight: "800", color: "#FFF" }]}>
                      {t("notifications.followRequestAccept")}
                    </Text>
                  </PressableScale>
                  <PressableScale
                    testID={`follow-request-decline-${r.id}`}
                    accessibilityRole="button"
                    onPress={() => answerRequest(r, "decline")}
                    style={{
                      flex: 1,
                      minHeight: 44,
                      justifyContent: "center",
                      alignItems: "center",
                      borderRadius: RADIUS.control,
                      backgroundColor: MATERIALS.surfaceSunken,
                      borderWidth: 1.5,
                      borderColor: COLORS.peach,
                    }}
                  >
                    <Text style={[TYPE.callout, { fontWeight: "800", color: COLORS.mutedBrown }]}>
                      {t("notifications.followRequestDecline")}
                    </Text>
                  </PressableScale>
                </View>
              </Card>
            ))}
          </View>
        ) : null}
        {/* Loading / error gates (AUDIT_2026-09 A-09): the list used to render "all caught
            up" while the fetch was in flight and stayed that way on failure.
            (AUDIT_2026-12 A-41): gate on every source the merged list depends on, not
            just dbNotifications — otherwise access/follow-request/vet-note rows pop in
            a beat after the list already looks finished loading. */}
        {(dbLoading || followRequestsLoading || careGrantsLoading ||
          (currentPet?.id != null && vetNotesLoading)) &&
        filteredNotifications.length === 0 ? (
          <View style={{ alignItems: "center", paddingVertical: 80 }} testID="notifications-loading">
            <ActivityIndicator color={COLORS.coral} />
          </View>
        ) : dbError && filteredNotifications.length === 0 ? (
          <View
            style={{ alignItems: "center", paddingVertical: 80, paddingHorizontal: SPACING.xl, gap: SPACING.md }}
            testID="notifications-error"
          >
            <PawMark size={48} color={COLORS.coral} />
            <Text style={[TYPE.callout, { color: COLORS.warmBrown, textAlign: "center" }]}>
              {t("notifications.loadError")}
            </Text>
            <PressableScale
              onPress={() => refetchDb()}
              accessibilityRole="button"
              testID="notifications-retry"
              style={{
                backgroundColor: COLORS.coral,
                paddingHorizontal: SPACING.xl,
                paddingVertical: SPACING.sm,
                minHeight: 44,
                justifyContent: "center",
                borderRadius: 24,
              }}
            >
              <Text style={[TYPE.callout, { color: COLORS.cream, fontWeight: "700" }]}>
                {t("common.retry")}
              </Text>
            </PressableScale>
          </View>
        ) : filteredNotifications.length === 0 && showFollowRequests ? null : filteredNotifications.length === 0 ? (
          <View style={{ alignItems: "center", paddingVertical: 80 }}>
            <PawMark size={48} color={COLORS.coral} />
            <Text
              style={[
                TYPE.headline,
                { fontWeight: "700", color: COLORS.warmBrown, marginTop: SPACING.lg },
              ]}
            >
              {t("notifications.empty")}
            </Text>
            <Text
              style={[
                TYPE.callout,
                {
                  color: COLORS.mutedBrown,
                  marginTop: SPACING.sm,
                  textAlign: "center",
                  paddingHorizontal: SPACING.huge,
                },
              ]}
            >
              {t("notifications.emptyQuiet")}
            </Text>
          </View>
        ) : (
          filteredNotifications.map((notif) => {
            const isReminder = !!notif.reminderId;
            const displayInfo = isReminder
              ? getNotificationDisplayInfo(notif)
              : null;

            return (
              <SwipeToDelete
                key={notif.id}
                testID={`notification-row-${notif.id}`}
                onDelete={() => deleteRow(notif)}
                style={{ marginHorizontal: SPACING.lg, marginTop: SPACING.md }}
              >
              <PressableScale
                onPress={() => handleNotifTap(notif)}
                accessibilityRole="button"
                // An emergency card holds its own Call / Email buttons: VoiceOver must reach them one by one.
                accessible={!notif.isEmergency}
                // Screen readers cannot swipe a row: the same delete is an action on it.
                accessibilityHint={t("notifications.swipeToDeleteHint")}
                accessibilityActions={[{ name: "delete", label: t("notifications.delete") }]}
                onAccessibilityAction={(e) => {
                  if (e.nativeEvent.actionName === "delete") deleteRow(notif);
                }}
              >
                <Card
                  level={notif.read ? "none" : "sm"}
                  radius={RADIUS.card}
                  color={notif.read ? COLORS.card : COLORS.sand}
                  borderColor={notif.read ? MATERIALS.hairline : COLORS.coral}
                  style={{
                    padding: SPACING.lg,
                    shadowColor: notif.read ? "transparent" : COLORS.coral,
                    shadowOffset: { width: 0, height: 2 },
                    shadowOpacity: notif.read ? 0 : 0.1,
                    shadowRadius: 8,
                    elevation: notif.read ? 0 : 2,
                  }}
                >
                  <View style={{ flexDirection: "row", gap: SPACING.md }}>
                  {notif.avatar ? (
                    <Image
                      source={{ uri: notif.avatar }}
                      style={{
                        width: 44,
                        height: 44,
                        borderRadius: 22,
                        borderWidth: 2,
                        borderColor: COLORS.coral,
                      }}
                    />
                  ) : (
                    <View
                      style={{
                        width: 44,
                        height: 44,
                        borderRadius: 22,
                        backgroundColor: displayInfo
                          ? displayInfo.color + "20"
                          : notificationAccentColor(notif.type) + "20",
                        justifyContent: "center",
                        alignItems: "center",
                      }}
                    >
                      <Text style={{ fontSize: 20 }}>
                        {displayInfo ? (
                          displayInfo.icon
                        ) : (
                          <NotificationIcon type={notif.type} />
                        )}
                      </Text>
                    </View>
                  )}

                  <View style={{ flex: 1 }}>
                    {notif.isEmergency ? (
                      <Text
                        testID="emergency-badge"
                        style={[
                          TYPE.caption,
                          { fontWeight: "800", color: COLORS.coral, textTransform: "uppercase", marginBottom: SPACING.xs },
                        ]}
                      >
                        {t("notifications.emergencyBadge")}
                      </Text>
                    ) : null}
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                        marginBottom: SPACING.xs,
                      }}
                    >
                      <Text
                        style={[
                          TYPE.callout,
                          {
                            fontWeight: "800",
                            color: COLORS.warmBrown,
                            flex: 1,
                            marginRight: SPACING.sm,
                          },
                        ]}
                      >
                        {notif.title}
                      </Text>
                      <Text
                        style={[
                          TYPE.caption,
                          { letterSpacing: 0, fontWeight: "500", color: COLORS.mutedBrown },
                        ]}
                      >
                        {formatTimestamp(notif.timestamp, t)}
                      </Text>
                    </View>
                    <Text
                      style={[
                        TYPE.subhead,
                        {
                          fontWeight: "500",
                          color: COLORS.mutedBrown,
                          lineHeight: 19,
                          marginBottom: isReminder && notif.actionLabel ? SPACING.sm : 0,
                        },
                      ]}
                    >
                      {notif.message}
                    </Text>

                    {notif.isEmergency ? (
                      <EmergencyContactActions
                        finder={notif.finder}
                        onOpen={() => {
                          if (!notif.read) markRead.mutate({ ids: [notif._dbId] });
                        }}
                      />
                    ) : null}

                    {/* A reminder that was answered keeps its row with the new status (TestFlight 1.0.7, item 2.4) */}
                    {isReminder && reminderRowStatusLine(notif, t) ? (
                      <Text
                        testID="reminder-row-status"
                        style={[TYPE.footnote, { fontWeight: "700", color: COLORS.warmBrown, marginBottom: SPACING.sm }]}
                      >
                        {reminderRowStatusLine(notif, t)}
                        {notif.hasNote ? ` · ${t("notifications.reminderStatus.noteAdded")}` : ""}
                      </Text>
                    ) : null}

                    {/* Given: the quick way back to that dose, to add what happened after (item 2.2) */}
                    {isReminder && canAddNoteFromRow(notif) ? (
                      <PressableScale
                        onPress={() => {
                          if (!notif.read) markNotificationRead(notif.id);
                          router.push(reminderNoteRoute(notif));
                        }}
                        accessibilityRole="button"
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          borderWidth: 1.5,
                          borderColor: COLORS.coral,
                          borderRadius: RADIUS.control,
                          paddingHorizontal: SPACING.md,
                          paddingVertical: SPACING.sm,
                          alignSelf: "flex-start",
                        }}
                      >
                        <Text style={[TYPE.footnote, { flexShrink: 1, fontWeight: "700", color: COLORS.coral }]}>
                          {t("notifications.reminderStatus.addNote")}
                        </Text>
                      </PressableScale>
                    ) : null}

                    {/* Action button for reminder notifications (still waiting for an answer) */}
                    {isReminder && notif.actionLabel && !notif.status && (
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          // Brand coral for every reminder's action (the type colour made "Mark given" purple, R2-07).
                          backgroundColor: COLORS.coral,
                          borderRadius: RADIUS.control,
                          paddingHorizontal: SPACING.md,
                          paddingVertical: SPACING.sm,
                          alignSelf: "flex-start",
                        }}
                      >
                        <Text
                          style={[
                            TYPE.footnote,
                            { flexShrink: 1, fontWeight: "700", color: "#FFF", marginRight: SPACING.xs },
                          ]}
                        >
                          {notif.actionLabel}
                        </Text>
                        <ChevronRight size={14} color="#FFF" />
                      </View>
                    )}
                  </View>

                  {!notif.read && (
                    <View
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: 4,
                        backgroundColor: COLORS.coral,
                        position: "absolute",
                        // An emergency card starts with its badge line: keep the dot there, off the time.
                        top: notif.isEmergency ? 2 : 16,
                        right: 16,
                      }}
                    />
                  )}
                  </View>
                </Card>
              </PressableScale>
              </SwipeToDelete>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}

// Route-level crash fallback: a render error here shows "Try again" / "Go home" for this screen
// instead of the whole-app root boundary (which re-mounts the same crashing screen).
export { RouteErrorBoundary as ErrorBoundary } from "@/components/ErrorBoundary";
