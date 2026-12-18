// TestFlight 1.0.7: item 2.3 (reminders on top of Health) and item 2.2 (a clear place to add a note after a dose was
// marked "all good").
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
jest.mock("@/store/remindersStore", () => {
  const store = {
    reminders: [],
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
  default: () => null,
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

import HealthToday from "./HealthToday";

const NOW = mockToday.now;
const today = (h, m) => {
  const d = new Date(NOW);
  d.setHours(h, m, 0, 0);
  return d.toISOString();
};

afterEach(() => {
  mockToday.overdue = [];
  mockToday.medicalLogs = [];
  mockFollowUp.current = null;
  mockSearchParams = {};
});

test("reminders come before the Care Ring", () => {
  mockToday.overdue = [
    { id: "reminder_7_med_x", routineId: "7", petId: "2", type: "medical_care", title: "Heart pill", scheduledAt: "2026-06-10T15:34:00.000Z" },
  ];
  const { toJSON } = render(<HealthToday />);
  const texts = [];
  const walk = (node) => {
    if (node == null) return;
    if (typeof node === "string") texts.push(node);
    else if (Array.isArray(node)) node.forEach(walk);
    else walk(node.children);
  };
  walk(toJSON());
  const text = texts.join("|");
  expect(text.indexOf("Overdue (1)")).toBeGreaterThan(-1);
  expect(text.indexOf("Overdue (1)")).toBeLessThan(text.indexOf("CARE_RING"));
});

test("Done today lists today's doses with Add a note, which saves a follow-up log for that dose", async () => {
  mockToday.medicalLogs = [
    { id: 1, pet_id: 2, routine_id: 16, medical_care_item_id: "m1", name: "Ibuprofeno", given_at: today(8, 0), status: "given", created_at: today(8, 1) },
  ];
  const fetchMock = jest.fn(async () => ({ ok: true, json: async () => ({}) }));
  global.fetch = fetchMock;
  const { getByText, getByTestId } = render(<HealthToday />);
  getByTestId("today-done-section");
  getByText("Done today");
  getByText("Ibuprofeno");
  fireEvent.press(getByText("Add a note"));
  expect(mockFollowUp.current.visible).toBe(true);
  expect(mockFollowUp.current.reminder.title).toBe("Ibuprofeno");
  await act(async () => {
    await mockFollowUp.current.onSubmit({ reactionOrIssue: { reaction: "yes" }, notes: "Vomitó" });
  });
  const body = JSON.parse(fetchMock.mock.calls[0][1].body);
  expect(body).toMatchObject({ status: "follow_up", routineId: 16, medicalCareItemId: "m1", notes: "Vomitó", givenAt: today(8, 0) });
  getByText("Note saved to Ibuprofeno");
});

test("no dose logged today: no Done today section", () => {
  mockToday.medicalLogs = [];
  const { queryByTestId } = render(<HealthToday />);
  expect(queryByTestId("today-done-section")).toBeNull();
});
