// A wellness check stored without a time rings at 09:00 (reminderGenerator), but reopening it in the form showed
// 18:00, so a Save (of anything, e.g. a note) stored 18:00 and silently moved the reminder. The form now shows and
// keeps 09:00, the time it actually rings.
import React from "react";
import { Alert } from "react-native";
import { render, fireEvent } from "@testing-library/react-native";

jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock("en").useTranslation(),
}));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaView: ({ children }) => children,
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ currentPet: { id: "p1", name: "Luna" } }) }));
jest.mock("@/utils/calendarIntegration", () => ({ addWalkToCalendar: jest.fn(), addWalksToCalendar: jest.fn() }));
jest.mock("@/store/routinesStore", () => {
  const state = { deleteRoutine: jest.fn() };
  const store = (sel) => (sel ? sel(state) : state);
  store.getState = () => state;
  return { __esModule: true, default: store };
});

import { normalizeRoutineShape } from "@/utils/routineShape";
import { generateRemindersFromRoutine } from "@/utils/reminderGenerator";
import WellnessCheckRoutineModal from "./WellnessCheckRoutineModal";

const STORED = {
  id: "42",
  petId: "6",
  type: "wellness_check",
  isActive: true,
  notificationEnabled: true,
  createdAt: "2026-11-01T12:00:00.000Z",
  title: "Wellness Check",
  wellnessCheckItems: [
    { id: "wellness_general_1", checkType: "general", frequency: "daily", days: [], reminderEnabled: true, active: true },
  ],
};

const localHours = (routine) =>
  [...new Set(generateRemindersFromRoutine(routine, 3).map((r) => new Date(r.scheduledAt).getHours()))];

test("a check with no stored time reopens at the time it rings (09:00), and Save keeps it there", () => {
  const routine = normalizeRoutineShape(STORED);
  expect(localHours(routine)).toEqual([9]);

  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const onSave = jest.fn();
  const api = render(<WellnessCheckRoutineModal visible onClose={jest.fn()} onSave={onSave} editingRoutine={routine} />);
  expect(api.queryAllByText(/18:00/)).toHaveLength(0);
  fireEvent.press(api.getByText(/Save changes/i));
  expect(alert).not.toHaveBeenCalled();
  const saved = onSave.mock.calls[0][0].wellnessCheckSchedule;
  expect(saved[0].preferredTime).toBe("09:00");
  expect(localHours({ ...routine, wellnessCheckItems: saved })).toEqual([9]);
  alert.mockRestore();
});
