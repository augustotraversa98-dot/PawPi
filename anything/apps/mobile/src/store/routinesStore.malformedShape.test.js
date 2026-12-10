// QA 2026-12-04 (F-10): production wellness routine 37 stores its items as an OBJECT { day, time, frequency }.
// Loading such a row must not error the routines screen, and the dog's OTHER routines must still get reminders.
// The stored row is never rewritten by a load.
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
  default: { getState: () => ({ notifications: [], markNotificationRead: jest.fn(), addNotification: jest.fn() }) },
}));

import useRoutinesStore from "./routinesStore";
import useRemindersStore from "./remindersStore";

const row = (over) => ({
  pet_id: 7,
  is_active: true,
  notification_enabled: true,
  title: "x",
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  deleted_at: null,
  ...over,
});

test("a wellness row with an object schedule loads as its one General check; the walk routine still generates reminders", async () => {
  jest.spyOn(console, "log").mockImplementation(() => {});
  const wellness = row({
    id: 37,
    routine_type: "wellness_check",
    wellness_check_schedule: { day: "monday", time: "09:00", frequency: "weekly" },
    times: { t: "09:00" },
    days: "monday",
  });
  const walk = row({
    id: 38,
    routine_type: "walk",
    walk_schedule: [{ id: "w1", name: "Morning", time: "08:00", frequency: "daily", reminderEnabled: true }],
  });
  const body = { routines: [wellness, walk] };
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => body }));

  const result = await useRoutinesStore.getState().loadRoutines(7);

  const state = useRoutinesStore.getState();
  expect(state.error).toBeNull();
  expect(result).toHaveLength(2);
  const w = result.find((r) => r.id === "37");
  expect(w.wellnessCheckItems).toEqual([expect.objectContaining({ checkType: "general", preferredTime: "09:00", days: [0] })]);
  expect(w.times).toEqual([]);
  expect(w.days).toEqual([]);
  // The fetched row itself is untouched (nothing is written back).
  expect(wellness.wellness_check_schedule).toEqual({ day: "monday", time: "09:00", frequency: "weekly" });
  const reminders = useRemindersStore.getState().reminders;
  expect(reminders.some((r) => String(r.routineId) === "38")).toBe(true);
  expect(global.fetch.mock.calls.every(([, opts]) => !opts || !opts.method || opts.method === "GET")).toBe(true);
});

test("RISKY guard: a routine the generator throws on is skipped; the others still get their reminders", async () => {
  jest.spyOn(console, "log").mockImplementation(() => {});
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  useRemindersStore.setState({ reminders: [] });
  // A walk item whose time is a number (`.split` is not a function) used to fail the whole load.
  const broken = row({
    id: 40,
    routine_type: "walk",
    walk_schedule: [{ id: "w9", name: "Bad", time: 800, frequency: "daily", reminderEnabled: true }],
  });
  const feeding = row({
    id: 41,
    routine_type: "feeding",
    feeding_schedule: [{ id: "m1", name: "Breakfast", time: "07:30", frequency: "daily", reminderEnabled: true }],
  });
  const body = { routines: [broken, feeding] };
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => body }));

  const result = await useRoutinesStore.getState().loadRoutines(8);

  expect(useRoutinesStore.getState().error).toBeNull();
  expect(result).toHaveLength(2);
  const reminders = useRemindersStore.getState().reminders;
  expect(reminders.some((r) => String(r.routineId) === "41")).toBe(true);
  warn.mockRestore();
});
