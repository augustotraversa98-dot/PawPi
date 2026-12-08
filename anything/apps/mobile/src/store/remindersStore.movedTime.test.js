// TestFlight 1.0.7, item 2.1: a dose marked done, then its time changed (A → B), never came back in the upcoming
// reminders. Instance ids carry the day and the dose's position, not the clock time, so the done instance at A
// swallowed the regenerated one at B (id dedup) and its done mark kept hiding it.
jest.mock("expo-notifications", () => ({
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  requestPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  scheduleNotificationAsync: jest.fn(async () => "notif-id"),
  cancelScheduledNotificationAsync: jest.fn(async () => {}),
  getAllScheduledNotificationsAsync: jest.fn(async () => []),
  AndroidNotificationPriority: { HIGH: "high", DEFAULT: "default" },
}));
jest.mock("./socialPetStore", () => ({
  __esModule: true,
  default: { getState: () => ({ notifications: [], markNotificationRead: jest.fn() }) },
}));

import useRemindersStore, { movedToNewTime } from "./remindersStore";
import { instanceTimes, movedInstanceIds } from "./routinesStore";

const H = 60 * 60 * 1000;
const NOW = Date.now();
const inst = (id, ms, extra = {}) => ({
  id,
  routineId: "16",
  petId: "2",
  type: "medical_care",
  title: "Ibuprofeno",
  scheduledAt: new Date(ms).toISOString(),
  nextTriggerAt: new Date(ms).toISOString(),
  notificationEnabled: true,
  status: "pending",
  ...extra,
});

beforeEach(() => {
  useRemindersStore.setState({ reminders: [], snoozes: {}, resolvedByPet: {} });
});

test("movedToNewTime: same id at another time still ahead", () => {
  expect(movedToNewTime(inst("a", NOW - 60000), inst("a", NOW + H), NOW)).toBe(true);
  expect(movedToNewTime(inst("a", NOW + H), inst("a", NOW + H), NOW)).toBe(false); // unchanged
  expect(movedToNewTime(inst("a", NOW + H), inst("a", NOW - H), NOW)).toBe(false); // moved into the past
});

test("a done dose moved to a later time comes back at its new time (edit path)", async () => {
  useRemindersStore.setState({
    reminders: [inst("reminder_16_med1_d_1", NOW - 60 * 1000, { status: "completed" })],
  });
  await useRemindersStore.getState().addRemindersFromRoutine([inst("reminder_16_med1_d_1", NOW + 30 * 60 * 1000)]);
  const [r] = useRemindersStore.getState().reminders;
  expect(useRemindersStore.getState().reminders).toHaveLength(1);
  expect(r.status).toBe("pending");
  expect(new Date(r.scheduledAt).getTime()).toBe(NOW + 30 * 60 * 1000);
});

test("a done dose whose time did NOT change stays done", async () => {
  useRemindersStore.setState({
    reminders: [inst("reminder_16_med1_d_1", NOW + H, { status: "completed" })],
  });
  await useRemindersStore.getState().addRemindersFromRoutine([inst("reminder_16_med1_d_1", NOW + H)]);
  expect(useRemindersStore.getState().reminders[0].status).toBe("completed");
});

test("a reload (another phone edited the time) also brings the moved dose back", async () => {
  useRemindersStore.setState({
    reminders: [inst("reminder_16_med1_d_1", NOW - 60 * 1000, { status: "completed" })],
  });
  await useRemindersStore
    .getState()
    .syncPetReminders("2", [inst("reminder_16_med1_d_1", NOW + H)], [{ id: "16", isActive: true }]);
  const [r] = useRemindersStore.getState().reminders;
  expect(r.status).toBe("pending");
  expect(new Date(r.scheduledAt).getTime()).toBe(NOW + H);
});

test("movedInstanceIds: the done/skip marks to clear after a time edit", () => {
  const before = instanceTimes([inst("x1", NOW + H), inst("x2", NOW + 2 * H), inst("other", NOW + H, { routineId: "9" })], "16");
  const after = [inst("x1", NOW + 1.5 * H), inst("x2", NOW + 2 * H)];
  expect(movedInstanceIds(before, after, "16", NOW)).toEqual(["x1"]);
});
