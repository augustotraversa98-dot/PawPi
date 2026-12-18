// Tats, Dec 2026: Today ("Hoy") showed the heartworm dose in "Done today" with "Add a note", but not the dinner or the
// walk, so there was nowhere to write a comment on them. Meals and walks logged today now show there too, each with its
// own note (add / edit / delete) and the earlier notes on the same meal or on walks.
import React from "react";
import { render, fireEvent, act } from "@testing-library/react-native";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("@/components/Health/CareRingCard", () => ({ CareRingCard: () => { const { Text } = require("react-native"); return <Text>CARE_RING</Text>; } }));
jest.mock("@/components/Health/PackStreaksCard", () => ({ PackStreaksCard: () => null }));
jest.mock("@/components/Health/LeaderboardCard", () => ({ LeaderboardCard: () => null }));
jest.mock("@/components/Health/ActivityInsightCard", () => ({ ActivityInsightCard: () => null }));
jest.mock("@/components/Health/VetSummaryReadinessCard", () => ({ VetSummaryReadinessCard: () => null }));
jest.mock("@/components/Health/CarePlans/CarePlansSection", () => ({ CarePlansSection: () => null }));
jest.mock("@/components/Health/ReproductiveCycle/ReproductiveCycleCard", () => ({ ReproductiveCycleCard: () => null }));
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush }),
  router: { setParams: jest.fn() },
  useLocalSearchParams: () => mockSearchParams,
}));
let mockSearchParams = {};
const mockPush = jest.fn();
const mockDetailProps = { current: null };
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: { id: 2, name: "Carly" }, setCurrentPet: jest.fn() }),
  usePetProfile: () => ({ data: [{ id: 2, name: "Carly" }] }),
}));
jest.mock("@/hooks/useVetAppointmentReminders", () => ({
  useVetAppointmentReminders: () => ({ data: [] }),
}));
let mockReminders = [];
jest.mock("@/store/remindersStore", () => {
  const store = {
    get reminders() {
      return mockReminders;
    },
    snoozes: {},
    completeReminder: jest.fn(),
    snoozeReminder: jest.fn(),
    clearSnooze: jest.fn(),
  };
  return {
    __esModule: true,
    default: (selector) => (selector ? selector(store) : store),
  };
});
jest.mock("@/store/routinesStore", () => ({
  __esModule: true,
  default: (selector) =>
    selector({ routines: [], loadRoutines: jest.fn() }),
}));
jest.mock("./Reminders/CountdownCard", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("./FeedingCountdownCard", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("./WalkActivity/WalkCountdownCard", () => ({
  __esModule: true,
  default: (props) => {
    mockWalkCard.current = props;
    return null;
  },
}));
jest.mock("./VetAppointmentDetailModal", () => ({
  __esModule: true,
  default: (props) => {
    mockDetailProps.current = props;
    return null;
  },
}));
jest.mock("./VetAppointmentCountdownCard", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("./Reminders/SnoozeModal", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("./PhotoCheck/PhotoCheckCaptureModal", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("./Reminders/MedicalCareIssueModal", () => ({
  __esModule: true,
  default: (props) => {
    if (props.followUp) mockFollowUp.current = props;
    return null;
  },
}));
const mockFollowUp = { current: null };
jest.mock("./WellnessCheck/WellnessLogModal", () => ({
  __esModule: true,
  default: () => null,
}));
const mockCareSheet = { current: null };
jest.mock("./CareNoteSheet", () => ({
  __esModule: true,
  default: (props) => {
    mockCareSheet.current = props;
    return null;
  },
}));
const mockWalkCard = { current: null };
jest.mock("./FeedingIssueModal", () => ({
  __esModule: true,
  default: () => null,
}));

// Controlled per-test return for the hook the section derives from.
const mockToday = {
  overdue: [],
  dismiss: jest.fn(),
  dismissedKeys: new Set(),
  isLoading: false,
  now: new Date("2026-06-10T17:51:00+02:00").getTime(),
  refreshNow: jest.fn(),
};
jest.mock("@/hooks/useTodayReminders", () => ({
  useTodayReminders: () => mockToday,
}));

jest.mock("@/utils/reminderSections", () => ({
  sectionTodayReminders: () => ({ dueSoon: mockReminders, nextUp: [], snoozed: [] }),
}));

import HealthToday from "./HealthToday";

const NOW = mockToday.now;
const today = (h, m) => {
  const d = new Date(NOW);
  d.setHours(h, m, 0, 0);
  return d.toISOString();
};
const daysAgo = (n, h = 21) => {
  const d = new Date(NOW);
  d.setDate(d.getDate() - n);
  d.setHours(h, 0, 0, 0);
  return d.toISOString();
};

let fetchMock;
beforeEach(() => {
  fetchMock = jest.fn(async () => ({ ok: true, json: async () => ({}) }));
  global.fetch = fetchMock;
});
afterEach(() => {
  mockToday.medicalLogs = [];
  mockToday.foodLogs = [];
  mockToday.walkLogs = [];
  mockCareSheet.current = null;
  mockWalkCard.current = null;
  mockReminders = [];
  mockSearchParams = {};
});

test("Done today lists today's meals and walks (not water, not yesterday) next to the doses", () => {
  mockToday.foodLogs = [
    { id: 10, pet_id: 2, meal_type: "Cena", logged_at: today(9, 30), notes: null },
    { id: 11, pet_id: 2, meal_type: "breakfast", logged_at: today(8, 0), notes: "Logged as usual" },
    { id: 12, pet_id: 2, meal_type: "water", logged_at: today(10, 0) },
    { id: 13, pet_id: 2, meal_type: "Cena", logged_at: daysAgo(1), notes: "Dejó la mitad" },
  ];
  mockToday.walkLogs = [{ id: 20, pet_id: 2, start_time: today(7, 0), duration_minutes: 30, notes: "Tiró mucho" }];
  const { getByTestId, getByText, queryByTestId, queryByText } = render(<HealthToday />);
  getByTestId("today-done-section");
  getByTestId("today-done-care-food:10");
  getByText("Cena");
  // a meal logged from Track carries a key: shown in words
  getByText("Breakfast");
  getByTestId("today-done-care-walk:20");
  getByText("Walk · 30 min");
  getByText("Note: Tiró mucho");
  // the English auto-text older builds stored is not a note
  expect(queryByText("Note: Logged as usual")).toBeNull();
  expect(queryByTestId("today-done-care-food:12")).toBeNull();
  expect(queryByTestId("today-done-care-food:13")).toBeNull();
});

test("Add a note on a meal saves the note on that meal, and the sheet shows earlier notes on the same meal", async () => {
  mockToday.foodLogs = [
    { id: 10, pet_id: 2, meal_type: "Cena", logged_at: today(9, 30), notes: null },
    { id: 13, pet_id: 2, meal_type: "Cena", logged_at: daysAgo(1), notes: "Dejó la mitad" },
    { id: 14, pet_id: 2, meal_type: "Desayuno", logged_at: daysAgo(1, 8), notes: "Otra comida" },
  ];
  const { getByTestId, getByText } = render(<HealthToday />);
  fireEvent.press(getByTestId("today-done-care-note-food:10"));
  expect(mockCareSheet.current.visible).toBe(true);
  expect(mockCareSheet.current.title).toBe("Cena");
  expect(mockCareSheet.current.history.map((h) => h.note)).toEqual(["Dejó la mitad"]);
  await act(async () => {
    await mockCareSheet.current.onSave(mockCareSheet.current.entry, "Comió poco");
  });
  expect(fetchMock.mock.calls[0][0]).toBe("/api/health/food-logs?id=10");
  expect(fetchMock.mock.calls[0][1].method).toBe("PATCH");
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ notes: "Comió poco" });
  getByText("Note saved to Cena");
});

test("Delete on a walk's note clears it (PATCH notes null); the walk stays", async () => {
  mockToday.walkLogs = [{ id: 20, pet_id: 2, start_time: today(7, 0), duration_minutes: 30, notes: "Tiró mucho" }];
  const { getByTestId, getByText } = render(<HealthToday />);
  getByText("See note");
  fireEvent.press(getByTestId("today-done-care-note-walk:20"));
  await act(async () => {
    await mockCareSheet.current.onDelete(mockCareSheet.current.entry);
  });
  expect(fetchMock.mock.calls[0][0]).toBe("/api/health/walk-logs?id=20");
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ notes: null });
  expect(fetchMock.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
});

test("Walk done on a walk reminder saves a walk log (it used to store only a dismissal)", async () => {
  mockReminders = [
    { id: "reminder_5_walk_a", routineId: "5", petId: "2", type: "walk", title: "Paseo mañana", scheduledAt: today(18, 30), walkDuration: 25, walkPace: "normal", status: "pending" },
  ];
  render(<HealthToday />);
  expect(mockWalkCard.current).not.toBeNull();
  await act(async () => {
    await mockWalkCard.current.onComplete(mockWalkCard.current.reminder, { action: "walked" });
  });
  const post = fetchMock.mock.calls.find(([url]) => url === "/api/health/walk-logs");
  expect(post).toBeTruthy();
  expect(JSON.parse(post[1].body)).toMatchObject({ petId: "2", durationMinutes: 25, pace: "normal", notes: null });
  expect(mockToday.dismiss).toHaveBeenCalled();
});

test("a walk the timer already saved is not saved twice", async () => {
  mockReminders = [
    { id: "reminder_5_walk_a", routineId: "5", petId: "2", type: "walk", title: "Paseo", scheduledAt: today(18, 30), status: "pending" },
  ];
  render(<HealthToday />);
  await act(async () => {
    await mockWalkCard.current.onLogged(mockWalkCard.current.reminder);
  });
  expect(fetchMock.mock.calls.some(([url]) => url === "/api/health/walk-logs")).toBe(false);
});
