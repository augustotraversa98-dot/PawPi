// Health → Today (reminders & health audit, Dec 2026): "Done" on a reminder that has no health log to match it
// (walk, a legacy medication, preventive, vaccine…) lived only in memory. After a restart the dose marked done showed
// again and its alarm rang. It is now stored as the instance's dismissal before the card is completed.

import React from "react";
import { render, act } from "@testing-library/react-native";
import { Alert } from "react-native";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("@/components/Health/CareRingCard", () => ({ CareRingCard: () => null }));
jest.mock("@/components/Health/PackStreaksCard", () => ({ PackStreaksCard: () => null }));
jest.mock("@/components/Health/LeaderboardCard", () => ({ LeaderboardCard: () => null }));
jest.mock("@/components/Health/ActivityInsightCard", () => ({ ActivityInsightCard: () => null }));
jest.mock("@/components/Health/VetSummaryReadinessCard", () => ({ VetSummaryReadinessCard: () => null }));
jest.mock("@/components/Health/CarePlans/CarePlansSection", () => ({ CarePlansSection: () => null }));
jest.mock("@/components/Health/ReproductiveCycle/ReproductiveCycleCard", () => ({ ReproductiveCycleCard: () => null }));
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: jest.fn() }),
  useLocalSearchParams: () => mockSearchParams,
}));
let mockSearchParams = {};
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
const mockInvalidate = jest.fn();
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: mockInvalidate }),
}));
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: { id: 2, name: "Carly" }, setCurrentPet: jest.fn() }),
  usePetProfile: () => ({ data: [{ id: 2, name: "Carly" }] }),
}));
jest.mock("@/hooks/useVetAppointmentReminders", () => ({
  useVetAppointmentReminders: () => ({ data: [] }),
}));
const mockComplete = jest.fn();
jest.mock("@/store/remindersStore", () => {
  const store = {
    reminders: [],
    snoozes: {},
    completeReminder: (...args) => mockComplete(...args),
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
const mockCountdownProps = {};
jest.mock("./Reminders/CountdownCard", () => ({
  __esModule: true,
  default: (props) => {
    mockCountdownProps.current = props;
    return null;
  },
}));
const mockCardProps = {};
jest.mock("./FeedingCountdownCard", () => ({
  __esModule: true,
  default: (props) => {
    mockCardProps.current = props;
    return null;
  },
}));
jest.mock("./WalkActivity/WalkCountdownCard", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("./VetAppointmentDetailModal", () => ({
  __esModule: true,
  default: () => null,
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
  default: () => null,
}));
jest.mock("./WellnessCheck/WellnessLogModal", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("./FeedingIssueModal", () => ({
  __esModule: true,
  default: () => null,
}));

const medication = {
  id: "reminder_7_2026-06-10_0",
  routineId: "7",
  petId: "2",
  type: "medication",
  title: "Apoquel",
  scheduledAt: "2026-06-10T19:00:00.000Z",
  nextTriggerAt: "2026-06-10T19:00:00.000Z",
  timeSensitive: true,
};

const mockDismiss = jest.fn();
jest.mock("@/hooks/useTodayReminders", () => ({
  useTodayReminders: () => ({
    overdue: [],
    dismiss: (...args) => mockDismiss(...args),
    dismissEarly: jest.fn(),
    dismissedKeys: new Set(),
    earlyDismissedKeys: new Set(),
    isLoading: false,
    now: new Date("2026-06-10T20:31:00+02:00").getTime(),
    refreshNow: jest.fn(),
  }),
}));
jest.mock("@/utils/reminderSections", () => ({
  sectionTodayReminders: () => ({ dueSoon: [mockMedication()], nextUp: [], snoozed: [] }),
}));
const mockMedication = () => medication;

import HealthToday from "./HealthToday";

beforeEach(() => {
  mockComplete.mockClear();
  mockDismiss.mockReset();
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
  global.fetch = jest.fn();
});
afterEach(() => jest.restoreAllMocks());

test("Done on a reminder without a matching health log is stored (survives a restart), then completed", async () => {
  mockDismiss.mockResolvedValue(undefined);
  const screen = render(<HealthToday />);
  await act(async () => {
    await mockCountdownProps.current.onComplete(medication);
  });
  expect(mockDismiss).toHaveBeenCalledWith(medication);
  expect(mockComplete).toHaveBeenCalledWith(medication.id);
  // Confirmed on screen, with no pop-up to tap OK on.
  expect(screen.getByTestId("today-notice")).toBeTruthy();
  expect(screen.getByText("Apoquel marked as complete")).toBeTruthy();
  expect(Alert.alert).not.toHaveBeenCalled();
});

test("if the done mark cannot be stored, the reminder stays and the person is told", async () => {
  mockDismiss.mockRejectedValue(new Error("offline"));
  render(<HealthToday />);
  await act(async () => {
    await mockCountdownProps.current.onComplete(medication);
  });
  expect(mockComplete).not.toHaveBeenCalled();
  expect(Alert.alert).toHaveBeenCalledWith(
    expect.stringMatching(/save/i),
    expect.any(String),
  );
});
