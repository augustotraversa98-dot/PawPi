// TestFlight 1.0.7, item 2.6: a time-sensitive ibuprofen alert could not be snoozed nor marked given from the alert.
// Reminder alerts now carry buttons (both platforms): "Mark given" opens Today and logs that dose, "Snooze 15 min"
// snoozes without opening the app.

let responseListener;
const mockGetLast = jest.fn(async () => null);
const mockSchedule = jest.fn(async () => "id");
const mockDismiss = jest.fn(async () => {});
jest.mock("expo-notifications", () => ({
  addNotificationResponseReceivedListener: jest.fn((cb) => {
    responseListener = cb;
    return { remove: jest.fn() };
  }),
  getLastNotificationResponseAsync: (...a) => mockGetLast(...a),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  scheduleNotificationAsync: (...a) => mockSchedule(...a),
  dismissNotificationAsync: (...a) => mockDismiss(...a),
  SchedulableTriggerInputTypes: { DATE: "date" },
  DEFAULT_ACTION_IDENTIFIER: "expo.modules.notifications.actions.DEFAULT",
}));
const mockPush = jest.fn();
jest.mock("expo-router", () => ({ router: { push: (...a) => mockPush(...a) } }));
jest.mock("@/utils/queryClient", () => ({ queryClient: { invalidateQueries: jest.fn() } }));
const mockSnooze = jest.fn(async () => {});
jest.mock("@/store/remindersStore", () => ({
  __esModule: true,
  default: { getState: () => ({ snoozeReminder: (...a) => mockSnooze(...a) }) },
}));
const mockOutcome = jest.fn();
jest.mock("@/utils/reminderBell", () => ({
  recordReminderPush: jest.fn(),
  markReminderOutcome: (...a) => mockOutcome(...a),
  REMINDER_OUTCOMES: { SNOOZED: "snoozed" },
}));

import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  registerNotificationTapRouting,
  markNavigationReady,
  reminderActionRoute,
  __resetNotificationDeepLinkForTests,
} from "./notificationDeepLink";
import { REMINDER_ACTIONS } from "./reminderActions";

const DATA = {
  reminderId: "reminder_16_med1_2026-12-08_1",
  petId: 2,
  type: "medical_care",
  routineId: "16",
  medicalCareItemId: "med1",
  scheduledAt: "2026-12-08T22:52:00.000Z",
};
const response = (actionIdentifier, date = 1) => ({
  actionIdentifier,
  notification: {
    date,
    request: {
      identifier: DATA.reminderId,
      content: { title: "💊 Mango · Ibuprofeno", body: "", data: DATA, interruptionLevel: "timeSensitive" },
    },
  },
});
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(async () => {
  __resetNotificationDeepLinkForTests();
  mockPush.mockClear();
  mockSchedule.mockClear();
  mockDismiss.mockClear();
  mockSnooze.mockClear();
  mockOutcome.mockClear();
  await AsyncStorage.clear();
});

test("Mark given opens Today on that dose and asks it to log it", () => {
  expect(reminderActionRoute(DATA, REMINDER_ACTIONS.GIVEN)).toEqual({
    pathname: "/(tabs)/health",
    params: { section: "today", reminderId: DATA.reminderId, petId: "2", logAction: "given" },
  });
  registerNotificationTapRouting();
  markNavigationReady();
  responseListener(response(REMINDER_ACTIONS.GIVEN));
  expect(mockPush).toHaveBeenCalledWith(expect.objectContaining({ params: expect.objectContaining({ logAction: "given" }) }));
});

test("a plain tap still only opens the dose (no log)", () => {
  registerNotificationTapRouting();
  markNavigationReady();
  responseListener(response("expo.modules.notifications.actions.DEFAULT"));
  expect(mockPush.mock.calls[0][0].params.logAction).toBeUndefined();
});

test("Snooze 15 min: no screen opens, the alert is stored as snoozed and rings again in 15 minutes", async () => {
  registerNotificationTapRouting();
  markNavigationReady();
  const before = Date.now();
  responseListener(response(REMINDER_ACTIONS.SNOOZE));
  await flush();
  await flush();
  expect(mockPush).not.toHaveBeenCalled();
  expect(mockDismiss).toHaveBeenCalledWith(DATA.reminderId);
  expect(mockSnooze).toHaveBeenCalledWith(DATA.reminderId, 15);
  expect(mockSchedule).toHaveBeenCalledTimes(1);
  const req = mockSchedule.mock.calls[0][0];
  expect(req.identifier).toBe(DATA.reminderId);
  expect(req.content.categoryIdentifier).toBe("medical_care"); // the buttons come back with it
  expect(req.trigger.channelId).toBe("urgent_reminders"); // still urgent on Android
  const at = req.trigger.date.getTime() - before;
  expect(at).toBeGreaterThanOrEqual(15 * 60 * 1000 - 1000);
  expect(at).toBeLessThanOrEqual(15 * 60 * 1000 + 5000);
  expect(mockOutcome).toHaveBeenCalledWith(DATA.reminderId, "snoozed", expect.any(Object));
});

test("the same snooze handed back on a later launch is not applied twice", async () => {
  registerNotificationTapRouting();
  responseListener(response(REMINDER_ACTIONS.SNOOZE, 5));
  await flush();
  await flush();
  __resetNotificationDeepLinkForTests(); // a new launch: memory is gone, the stored claim is not
  mockGetLast.mockResolvedValue(response(REMINDER_ACTIONS.SNOOZE, 5));
  registerNotificationTapRouting();
  await flush();
  await flush();
  await flush();
  expect(mockSnooze).toHaveBeenCalledTimes(1);
});

test("a snoozed alert that rings again can be snoozed again", async () => {
  registerNotificationTapRouting();
  responseListener(response(REMINDER_ACTIONS.SNOOZE, 5));
  await flush();
  await flush();
  responseListener(response(REMINDER_ACTIONS.SNOOZE, 6));
  await flush();
  await flush();
  expect(mockSnooze).toHaveBeenCalledTimes(2);
});
