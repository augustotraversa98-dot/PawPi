// AUDIT_2026-09 A-08: notification taps must route somewhere real, exactly once.

let responseListener;
const mockGetLast = jest.fn(async () => null);
jest.mock("expo-notifications", () => ({
  addNotificationResponseReceivedListener: jest.fn((cb) => {
    responseListener = cb;
    return { remove: jest.fn() };
  }),
  getLastNotificationResponseAsync: (...a) => mockGetLast(...a),
  addNotificationReceivedListener: jest.fn((cb) => {
    mockReceived.current = cb;
    return { remove: jest.fn() };
  }),
}));
const mockReceived = { current: null };
const mockPush = jest.fn();
jest.mock("expo-router", () => ({ router: { push: (...a) => mockPush(...a) } }));
const mockInvalidate = jest.fn();
jest.mock("@/utils/queryClient", () => ({ queryClient: { invalidateQueries: (...a) => mockInvalidate(...a) } }));

import {
  reminderTapRoute,
  pushTapRoute,
  registerNotificationTapRouting,
  registerSharingNotificationRefresh,
  serverNotificationRoute,
  postRoute,
  markNavigationReady,
  __resetNotificationDeepLinkForTests,
} from "./notificationDeepLink";

const response = (id, data) => ({ notification: { request: { identifier: id, content: { data } } } });
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  __resetNotificationDeepLinkForTests();
  mockPush.mockClear();
  mockInvalidate.mockClear();
  mockGetLast.mockReset().mockResolvedValue(null);
});

describe("reminderTapRoute", () => {
  test("vaccine / vet appointment reminders open the Vet Record section", () => {
    expect(reminderTapRoute({ type: "vaccine" })).toEqual({
      pathname: "/(tabs)/health",
      params: { section: "vet-record" },
    });
    expect(reminderTapRoute({ type: "vet_appointment" }).params.section).toBe("vet-record");
  });

  test("every other reminder opens Today, where the reminder is listed", () => {
    for (const type of ["feeding", "walk", "medication", "photo_check", "weight_check", undefined]) {
      expect(reminderTapRoute({ type })).toEqual({
        pathname: "/(tabs)/health",
        params: { section: "today" },
      });
    }
  });

  test("a reminder push opens Today on THAT reminder (and its dog), ready to log", () => {
    expect(
      reminderTapRoute({ reminderId: "reminder_7_0_2026-12-06_0900", petId: 12, type: "medical_care" }),
    ).toEqual({
      pathname: "/(tabs)/health",
      params: { section: "today", reminderId: "reminder_7_0_2026-12-06_0900", petId: "12" },
    });
    expect(pushTapRoute({ reminderId: "reminder_7_x", type: "medication" }).params).toEqual({
      section: "today",
      reminderId: "reminder_7_x",
    });
  });
});

describe("pushTapRoute", () => {
  test("local reminder data routes to Health", () => {
    expect(pushTapRoute({ reminderId: "r1", type: "medication" }).pathname).toBe("/(tabs)/health");
  });

  test("server pushes without a screen of their own, and unknown payloads, open the in-app inbox", () => {
    expect(pushTapRoute({ type: "biz_order", subjectRef: "4" })).toEqual({ pathname: "/notifications" });
    expect(pushTapRoute(undefined)).toEqual({ pathname: "/notifications" });
    expect(pushTapRoute("junk")).toEqual({ pathname: "/notifications" });
  });
});

describe("a request to see a record", () => {
  test("opens Data access, whatever else the payload carries", () => {
    expect(pushTapRoute({ type: "care_access_requested", subjectRef: null })).toEqual({
      pathname: "/(tabs)/more/data-access",
    });
    expect(pushTapRoute({ type: "care_access_requested" })).toEqual({ pathname: "/(tabs)/more/data-access" });
    for (const type of ["care_share_accepted", "care_share_declined"]) {
      expect(pushTapRoute({ type })).toEqual({ pathname: "/(tabs)/more/data-access" });
    }
    // An invitation to a business opens the inbox, which switches to that business on tap.
    expect(pushTapRoute({ type: "care_share_offered", subjectRef: "3" })).toEqual({ pathname: "/notifications" });
  });

  test("missing or unknown data stays harmless", () => {
    for (const data of [null, undefined, 7, "", {}, { type: null }, { type: "care_access_other" }, { type: {} }]) {
      expect(pushTapRoute(data)).toEqual({ pathname: "/notifications" });
    }
  });

  test("an OS tap navigates there once the app is ready", () => {
    markNavigationReady();
    registerNotificationTapRouting();
    responseListener(response("n-access", { type: "care_access_requested", subjectRef: null }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/(tabs)/more/data-access" });
  });
});

describe("registerNotificationTapRouting", () => {
  test("a tap while running navigates immediately once navigation is ready", async () => {
    registerNotificationTapRouting();
    markNavigationReady();

    responseListener(response("n1", { type: "biz_order" }));

    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/notifications" });
  });

  test("the launch tap is parked until the EntryPoint marks navigation ready", async () => {
    mockGetLast.mockResolvedValue(response("launch", { reminderId: "r1", type: "vaccine" }));

    registerNotificationTapRouting();
    await flush();
    expect(mockPush).not.toHaveBeenCalled();

    markNavigationReady();
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/(tabs)/health", params: { section: "vet-record" } });
  });

  test("the same response delivered through both paths navigates once", async () => {
    mockGetLast.mockResolvedValue(response("dup", { type: "x" }));
    registerNotificationTapRouting();
    markNavigationReady();
    await flush();

    responseListener(response("dup", { type: "x" }));

    expect(mockPush).toHaveBeenCalledTimes(1);
  });

  test("unsubscribes", () => {
    const off = registerNotificationTapRouting();
    expect(typeof off).toBe("function");
    off();
  });
});

describe("reminder-setup nudge tap", () => {
  test("opens the screen where a reminder is created", () => {
    expect(pushTapRoute({ category: "care", nudge: "reminder_setup", petId: 5 })).toEqual({
      pathname: "/(tabs)/more/reminders",
    });
  });

  test("a normal reminder tap is unchanged", () => {
    expect(pushTapRoute({ reminderId: "r1", type: "feeding" })).toEqual({
      pathname: "/(tabs)/health",
      params: { section: "today", reminderId: "r1" },
    });
  });

  test("an OS tap on the nudge navigates there once the app is ready", async () => {
    markNavigationReady();
    registerNotificationTapRouting();
    responseListener(response("n-1", { category: "care", nudge: "reminder_setup", petId: 5 }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/(tabs)/more/reminders" });
  });
});

// R4-2: every notification the app or the server sends opens the screen where it can be acted on.
describe("R4-2 outside-the-flow taps", () => {
  test("a video consult reminder opens Telehealth (its Join button), not Health > Today", () => {
    const data = { reminderId: "telehealth_42_1767225600000", type: "telehealth" };
    expect(pushTapRoute(data)).toEqual({ pathname: "/service/telehealth" });
    expect(reminderTapRoute({ type: "telehealth" })).toEqual({ pathname: "/service/telehealth" });
  });

  test("the streak-save nudge opens Health > Today; the daily return nudge opens home", () => {
    expect(pushTapRoute({ category: "streak", petId: 3 })).toEqual({
      pathname: "/(tabs)/health",
      params: { section: "today" },
    });
    expect(pushTapRoute({ category: "streak" })).toEqual({ pathname: "/(tabs)/health", params: { section: "today" } });
    expect(pushTapRoute({ kind: "daily_return" })).toEqual({ pathname: "/(tabs)" });
  });

  test("family sharing: an invite opens Shared with me; an answer opens that dog's sharing", () => {
    expect(pushTapRoute({ type: "pet_share_invite", subjectRef: "12" })).toEqual({
      pathname: "/pet-sharing",
      params: { tab: "shared" },
    });
    for (const type of ["pet_share_accepted", "pet_share_declined", "pet_share_left"]) {
      expect(pushTapRoute({ type, subjectRef: 12 })).toEqual({ pathname: "/pet-sharing", params: { petId: "12" } });
      expect(pushTapRoute({ type, subjectRef: null })).toEqual({ pathname: "/pet-sharing" });
    }
    // Access is gone: nothing to open but the inbox sentence.
    expect(pushTapRoute({ type: "pet_share_revoked", subjectRef: "12" })).toEqual({ pathname: "/notifications" });
    expect(pushTapRoute({ type: "pet_share_owner_deleted", subjectRef: "12" })).toEqual({ pathname: "/notifications" });
  });

  test("lost alerts open the lost & found board; business pushes without an id open the hub tab", () => {
    expect(pushTapRoute({ type: "lost_alert", subjectRef: "9" })).toEqual({ pathname: "/lost-found" });
    expect(pushTapRoute({ type: "biz_booking", subjectRef: "5" })).toEqual({
      pathname: "/business/bookings",
      params: { bookingId: "5" },
    });
    expect(pushTapRoute({ type: "biz_booking_change" })).toEqual({ pathname: "/business/bookings" });
    expect(pushTapRoute({ type: "biz_message" })).toEqual({ pathname: "/business/messages" });
    // Types with no screen of their own keep the inbox.
    for (const type of ["biz_order", "biz_review", "biz_payout", "emergency_contact"]) {
      expect(pushTapRoute({ type })).toEqual({ pathname: "/notifications" });
    }
  });

  test("weekly digest / win-back open their screen for the dog in the push; walk requests open the walker workspace", () => {
    expect(pushTapRoute({ type: "weekly_digest", subjectRef: "12" })).toEqual({ pathname: "/weekly-digest", params: { petId: "12" } });
    expect(pushTapRoute({ type: "winback", subjectRef: "12" })).toEqual({ pathname: "/welcome-back", params: { petId: "12" } });
    expect(pushTapRoute({ type: "weekly_digest" })).toEqual({ pathname: "/weekly-digest" });
    expect(pushTapRoute({ type: "walk_request_targeted", subjectRef: "3" })).toEqual({ pathname: "/walker-walks" });
    expect(pushTapRoute({ type: "walk_request_broadcast" })).toEqual({ pathname: "/walker-walks" });
  });

  test("serverNotificationRoute: pack streak rows open Health > Today; others null", () => {
    for (const type of ["pack_invite", "pack_accepted", "boop"]) {
      expect(serverNotificationRoute(type, "1")).toEqual({ pathname: "/(tabs)/health", params: { section: "today" } });
    }
    for (const type of ["biz_order", "emergency_contact", undefined, null, "anything_new"]) {
      expect(serverNotificationRoute(type, "1")).toBeNull();
    }
  });

  test("a parked launch tap is dropped when the EntryPoint sends the person to sign-in or onboarding", async () => {
    for (const destination of ["/welcome", "/onboarding-photo"]) {
      __resetNotificationDeepLinkForTests();
      mockPush.mockClear();
      mockGetLast.mockResolvedValue(response(`l-${destination}`, { type: "booking_confirmed" }));
      registerNotificationTapRouting();
      await flush();
      markNavigationReady(destination);
      expect(mockPush).not.toHaveBeenCalled();
    }
    for (const destination of ["/(tabs)", "/business", undefined]) {
      __resetNotificationDeepLinkForTests();
      mockPush.mockClear();
      mockGetLast.mockResolvedValue(response(`ok-${destination}`, { type: "booking_confirmed" }));
      registerNotificationTapRouting();
      await flush();
      markNavigationReady(destination);
      expect(mockPush).toHaveBeenCalledWith({ pathname: "/service/past-bookings" });
    }
  });

  test("a tap that arrives while sign-in or onboarding is on screen does not open the inbox over it", () => {
    registerNotificationTapRouting();
    markNavigationReady("/onboarding-photo");
    responseListener(response("late-1", { type: "booking_confirmed" }));
    expect(mockPush).not.toHaveBeenCalled();
    markNavigationReady("/(tabs)");
    responseListener(response("late-2", { type: "booking_confirmed" }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/service/past-bookings" });
  });

  test("a response with no notification behind it (an app opened by a link) opens nothing", async () => {
    mockGetLast.mockResolvedValue({ notification: { request: { content: { data: {} } } } });
    registerNotificationTapRouting();
    markNavigationReady("/(tabs)");
    await flush();
    responseListener({ actionIdentifier: "expo.modules.notifications.actions.DEFAULT" });
    expect(mockPush).not.toHaveBeenCalled();
  });

  test("a family-sharing tap marks the sharing lists and pets stale before opening the screen", () => {
    markNavigationReady();
    registerNotificationTapRouting();
    responseListener(response("share-1", { type: "pet_share_invite", subjectRef: "4" }));
    const keys = mockInvalidate.mock.calls.map(([arg]) => arg.queryKey[0]);
    expect(keys).toEqual(expect.arrayContaining(["shared-with-me", "pet-grants", "pets"]));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/pet-sharing", params: { tab: "shared" } });
  });

  test("a family-sharing push received while open refreshes too; an unrelated one does not", () => {
    const qc = { invalidateQueries: jest.fn() };
    registerSharingNotificationRefresh(qc);
    const received = mockReceived.current;
    received({ request: { content: { data: { type: "paw" } } } });
    expect(qc.invalidateQueries).not.toHaveBeenCalled();
    received({ request: { content: { data: { type: "pet_share_revoked", subjectRef: "4" } } } });
    expect(qc.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["pets"] });
  });
});

// Every notification opens the exact thing it refers to (bell row and push alike).
describe("notifications open what they are about", () => {
  test("the welcome paw and a paw open THAT post on its dog's profile", () => {
    for (const type of ["welcome", "paw"]) {
      expect(serverNotificationRoute(type, "55", { petId: 9 })).toEqual({
        pathname: "/pet-profile",
        params: { petId: "9", postId: "55" },
      });
    }
  });

  test("a bark opens the post's barks", () => {
    expect(serverNotificationRoute("bark", "55", { petId: "9" })).toEqual({
      pathname: "/pet-profile",
      params: { petId: "9", postId: "55", openBarks: "1" },
    });
  });

  test("a push knows only the post: /post looks up its dog; no post id falls back to the feed", () => {
    expect(pushTapRoute({ type: "paw", subjectRef: "55" })).toEqual({ pathname: "/post", params: { postId: "55" } });
    expect(pushTapRoute({ type: "bark", subjectRef: "55" })).toEqual({
      pathname: "/post",
      params: { postId: "55", openBarks: "1" },
    });
    expect(postRoute(null, null)).toEqual({ pathname: "/(tabs)" });
  });

  test("follows open the other dog; a pending follow request push opens the inbox where it is answered", () => {
    for (const type of ["follow", "follow_accepted", "follow_request"]) {
      expect(serverNotificationRoute(type, "12")).toEqual({ pathname: "/pet-profile", params: { petId: "12" } });
    }
    expect(pushTapRoute({ type: "follow", subjectRef: "12" })).toEqual({ pathname: "/pet-profile", params: { petId: "12" } });
    expect(pushTapRoute({ type: "follow_request", subjectRef: "12" })).toEqual({ pathname: "/notifications" });
  });

  test("bookings and an accepted walk open that booking", () => {
    for (const type of ["booking_confirmed", "booking_cancelled", "booking_rescheduled", "walk_request_accepted"]) {
      expect(pushTapRoute({ type, subjectRef: "77" })).toEqual({
        pathname: "/service/booking-summary",
        params: { id: "77" },
      });
    }
  });

  test("adoption answers open the applications; a vet treatment opens Today for that dog", () => {
    expect(pushTapRoute({ type: "adoption_approved", subjectRef: "3" })).toEqual({
      pathname: "/service/adoption",
      params: { tab: "applications" },
    });
    expect(pushTapRoute({ type: "care_plan_sent", subjectRef: "8" })).toEqual({
      pathname: "/(tabs)/health",
      params: { section: "today", petId: "8" },
    });
  });

  test("a document that has been read opens Medical history for that dog, where the waiting list is", () => {
    expect(pushTapRoute({ type: "record_import_ready", subjectRef: "8" })).toEqual({
      pathname: "/(tabs)/health",
      params: { section: "vet-record", petId: "8" },
    });
    // Mail we could not match to a dog carries no pet: the section itself still opens.
    expect(serverNotificationRoute("record_import_ready", null)).toEqual({
      pathname: "/(tabs)/health",
      params: { section: "vet-record" },
    });
  });

  test("business: the booking picked out, the chat itself, the post with its comments", () => {
    expect(pushTapRoute({ type: "biz_booking", subjectRef: "41" })).toEqual({
      pathname: "/business/bookings",
      params: { bookingId: "41" },
    });
    expect(pushTapRoute({ type: "biz_message", subjectRef: "6" })).toEqual({
      pathname: "/provider-chat",
      params: { threadId: "6", meUserId: "" },
    });
    expect(
      serverNotificationRoute("biz_post_engagement", "300", { body: JSON.stringify({ kind: "paw", post_id: 300, provider_id: 4 }) }),
    ).toEqual({ pathname: "/service/provider-post", params: { providerId: "4", postId: "300" } });
    // An older row without the business id: the business's page, where its posts are.
    expect(serverNotificationRoute("biz_post_engagement", "300", { body: '{"kind":"paw"}' })).toEqual({
      pathname: "/business/profile",
    });
    expect(pushTapRoute({ type: "biz_adoption_application", subjectRef: "2" })).toEqual({ pathname: "/business-adoption" });
  });
});
