// With several dogs, a reminder push must say whose it is: "🍽️ Mango · Breakfast", not "🍽️ Breakfast" (Tats, 2026-12-05).
// The name comes from the pets list the app already holds; an alarm armed before the list loaded is re-armed with it.

const mockPending = [];
jest.mock("expo-notifications", () => ({
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  scheduleNotificationAsync: jest.fn(async (req) => {
    const i = mockPending.findIndex((p) => p.identifier === req.identifier);
    if (i >= 0) mockPending.splice(i, 1);
    mockPending.push({ identifier: req.identifier, content: req.content, trigger: req.trigger });
    return req.identifier;
  }),
  getAllScheduledNotificationsAsync: jest.fn(async () => mockPending.slice()),
  cancelScheduledNotificationAsync: jest.fn(async (id) => {
    const i = mockPending.findIndex((p) => p.identifier === id);
    if (i >= 0) mockPending.splice(i, 1);
  }),
  AndroidNotificationPriority: { HIGH: "high", DEFAULT: "default" },
  SchedulableTriggerInputTypes: { DATE: "date", DAILY: "daily" },
}));

import useRemindersStore from "./remindersStore";
import { resetPetAccessMemory } from "./petAccessStore";
import { queryClient } from "@/utils/queryClient";
import { PETS_QUERY_KEY } from "@/utils/launchQueries";

const NOW = new Date(2026, 11, 5, 6, 0, 0);
const at = (h) => new Date(NOW.getTime() + h * 3600e3).toISOString();
const reminder = (id, petId, extra = {}) => ({
  id,
  routineId: "r",
  petId: String(petId),
  type: "feeding",
  title: "Breakfast",
  description: "Time for breakfast",
  scheduledAt: at(2),
  nextTriggerAt: at(2),
  status: "upcoming",
  notificationEnabled: true,
  ...extra,
});
const titleOf = (id) => mockPending.find((p) => p.identifier === id)?.content.title;
const sync = () => useRemindersStore.getState().syncAlarms();

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] }).setSystemTime(NOW);
  mockPending.length = 0;
  resetPetAccessMemory();
  queryClient.clear();
  useRemindersStore.setState({ reminders: [], snoozes: {}, resolvedByPet: {} });
});
afterEach(() => jest.useRealTimers());

it("names the dog in each alert, per dog", async () => {
  queryClient.setQueryData(PETS_QUERY_KEY, [
    { id: 6, name: "Mango" },
    { id: 16, name: "Phoebe" },
  ]);
  useRemindersStore.setState({
    reminders: [
      reminder("a", 6),
      reminder("b", 16, { type: "medical_care", careType: "medication", title: "Apoquel", description: "16mg" }),
    ],
  });
  await sync();
  expect(titleOf("a")).toBe("🍽️ Mango · Breakfast");
  expect(titleOf("b")).toBe("💊 Phoebe · Apoquel");
});

it("without the pets list the alert reads as before, and gains the name once the list is there", async () => {
  useRemindersStore.setState({ reminders: [reminder("a", 6)] });
  await sync();
  expect(titleOf("a")).toBe("🍽️ Breakfast");

  queryClient.setQueryData(PETS_QUERY_KEY, [{ id: 6, name: "Mango" }]);
  await sync();
  expect(titleOf("a")).toBe("🍽️ Mango · Breakfast");
  expect(mockPending).toHaveLength(1);
});

it("a blank name is ignored", async () => {
  queryClient.setQueryData(PETS_QUERY_KEY, [{ id: 6, name: "  " }]);
  useRemindersStore.setState({ reminders: [reminder("a", 6)] });
  await sync();
  expect(titleOf("a")).toBe("🍽️ Breakfast");
});
