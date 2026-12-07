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

  test("server pushes and unknown payloads open the in-app inbox", () => {
    expect(pushTapRoute({ type: "booking_confirmed", subjectRef: "b:1" })).toEqual({ pathname: "/notifications" });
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

  test("lost alerts open the lost & found board; business pushes open the hub tab", () => {
    expect(pushTapRoute({ type: "lost_alert", subjectRef: "9" })).toEqual({ pathname: "/lost-found" });
    expect(pushTapRoute({ type: "biz_booking", subjectRef: "5" })).toEqual({ pathname: "/business/bookings" });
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
    for (const type of ["paw", "bark", "follow", undefined, null, "anything_new"]) {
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
      expect(mockPush).toHaveBeenCalledWith({ pathname: "/notifications" });
    }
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
