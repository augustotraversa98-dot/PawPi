// Health → Today: a feeding countdown card that already SAVED its food log hands the instance back
// only to be completed. It must not re-enter the "how did it go?" choice (which offered to log the
// same meal a second time), and the Care Ring is refreshed because a food log fills its Care segment.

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
jest.mock("./Reminders/CountdownCard", () => ({
  __esModule: true,
  default: () => null,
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

const feeding = {
  id: "reminder_3_feeding_2026-06-10_0",
  routineId: "3",
  petId: "2",
  type: "feeding",
  title: "Dinner",
  scheduledAt: "2026-06-10T16:00:00.000Z",
  nextTriggerAt: "2026-06-10T16:00:00.000Z",
  timeSensitive: true,
};

jest.mock("@/hooks/useTodayReminders", () => ({
  useTodayReminders: () => ({
    overdue: [],
    dismiss: jest.fn(),
    dismissEarly: jest.fn(),
    dismissedKeys: new Set(),
    earlyDismissedKeys: new Set(),
    isLoading: false,
    now: new Date("2026-06-10T17:51:00+02:00").getTime(),
    refreshNow: jest.fn(),
  }),
}));
jest.mock("@/utils/reminderSections", () => ({
  sectionTodayReminders: () => ({ dueSoon: [mockFeeding()], nextUp: [], snoozed: [] }),
}));
const mockFeeding = () => feeding;

import HealthToday from "./HealthToday";

beforeEach(() => {
  mockInvalidate.mockClear();
  mockComplete.mockClear();
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  global.fetch = jest.fn();
});
afterEach(() => jest.restoreAllMocks());

test("the card's own quick log only completes the instance: no choice dialog, no second log", async () => {
  render(<HealthToday />);
  expect(mockCardProps.current.reminder.id).toBe(feeding.id);
  await act(async () => {
    await mockCardProps.current.onComplete(feeding);
  });
  expect(mockComplete).toHaveBeenCalledWith(feeding.id);
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(global.fetch).not.toHaveBeenCalled();
  expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["care-ring", 2] });
});
