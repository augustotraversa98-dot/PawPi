// The Wellness Check form saves a custom check's name as `name` and a weight check's unit as `unit`
// (toWellnessScheduleEntry), but the card, the schedule summary, the reminder title and the form itself read
// `customName` / `weightUnit`. A custom check ("Uñas") showed as "Custom check" everywhere, reopened with an empty
// name that Save refused ("Please enter a name for your custom check."), and a kg weight check reopened as lbs.
// normalizeRoutineShape (applied to every stored routine) now reads both spellings. EN + ES.
import React from "react";
import { Alert, TextInput } from "react-native";
import { render, fireEvent } from "@testing-library/react-native";

jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en").useTranslation(),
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
import { getScheduleSummary } from "@/data/routinesData";
import RoutineCard from "./RoutineCard";
import WellnessCheckRoutineModal from "./WellnessCheckRoutineModal";

// A routine as the Wellness Check form stores it (wellness_check_schedule entries), read back through the store.
const STORED = {
  id: "41",
  petId: "6",
  type: "wellness_check",
  isActive: true,
  notificationEnabled: true,
  createdAt: "2026-11-01T12:00:00.000Z",
  title: "Wellness Check",
  wellnessCheckItems: [
    {
      id: "wellness_custom_1", checkType: "custom", name: "Uñas", frequency: "daily", preferredDay: 6,
      preferredTime: "10:00", days: [], unit: null, reminderEnabled: true, timeSensitive: false, notes: "", active: true,
    },
    {
      id: "wellness_weight_1", checkType: "weight", name: null, frequency: "weekly", preferredDay: 6,
      preferredTime: "09:00", days: [], unit: "kg", reminderEnabled: true, timeSensitive: false, notes: "", active: true,
    },
  ],
};
const routine = () => normalizeRoutineShape(STORED);

describe.each(["en", "es"])("stored wellness names and units (%s)", (lang) => {
  beforeEach(() => {
    global.__lang = lang;
  });
  afterAll(() => {
    delete global.__lang;
  });

  test("the reminder of a custom check is titled with its name", () => {
    const titles = generateRemindersFromRoutine(routine()).map((r) => r.title);
    expect(titles).toContain("Uñas");
  });

  test("the card and the schedule summary show the custom name", () => {
    const api = render(<RoutineCard routine={routine()} onEdit={jest.fn()} onToggle={jest.fn()} onDelete={jest.fn()} />);
    expect(api.queryAllByText(/Uñas/).length).toBeGreaterThan(0);
    expect(String(getScheduleSummary(routine()))).toMatch(/Uñas/);
  });

  test("reopening the form shows the name and kg, and Save keeps both (no 'missing name' alert)", () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const onSave = jest.fn();
    const api = render(<WellnessCheckRoutineModal visible onClose={jest.fn()} onSave={onSave} editingRoutine={routine()} />);
    expect(api.UNSAFE_getAllByType(TextInput).some((i) => i.props.value === "Uñas")).toBe(true);
    fireEvent.press(api.getByText(lang === "es" ? /Guardar cambios/i : /Save changes/i));
    expect(alert).not.toHaveBeenCalled();
    const saved = onSave.mock.calls[0][0].wellnessCheckSchedule;
    expect(saved.find((i) => i.checkType === "custom").name).toBe("Uñas");
    expect(saved.find((i) => i.checkType === "weight").unit).toBe("kg");
    alert.mockRestore();
  });
});

test("the stored row is never mutated, and a routine already using customName is returned as is", () => {
  const stored = JSON.parse(JSON.stringify(STORED));
  normalizeRoutineShape(stored);
  expect(stored).toEqual(STORED);
  const current = { ...STORED, wellnessCheckItems: [{ checkType: "custom", customName: "Ojos", weightUnit: "kg" }] };
  expect(normalizeRoutineShape(current)).toBe(current);
});
