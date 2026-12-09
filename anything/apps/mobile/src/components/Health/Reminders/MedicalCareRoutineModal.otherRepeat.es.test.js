// An "Other" care item's repeat is named in Spanish, in the list and in the form.
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";
import MedicalCareRoutineModal from "./MedicalCareRoutineModal";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("lucide-react-native", () => {
  const { Text } = require("react-native");
  const Edit3 = () => <Text>edit-icon</Text>;
  return new Proxy({}, { get: (_, key) => (key === "then" ? undefined : key === "Edit3" ? Edit3 : () => null) });
});
jest.mock("@/components/DateField", () => ({ __esModule: true, default: () => null }));
jest.mock("@/components/TimeField", () => ({ __esModule: true, default: () => null }));

it.each([
  ["daily", "Diario"],
  ["weekly", "Semanal"],
  ["biweekly", "Cada 2 semanas"],
  ["monthly", "Mensual"],
  ["every_3_months", "Cada 3 meses"],
  ["every_6_months", "Cada 6 meses"],
  ["yearly", "Anual"],
  ["one_time", "Una sola vez"],
  ["custom", "Personalizado"],
])("%s is shown as %s", (frequency, label) => {
  const routine = {
    id: "100",
    petId: "42",
    type: "medical_care",
    medicalCareItems: [
      { id: "item1", type: "other", name: "Limpieza", frequency, times: ["09:00"], nextDue: "2026-12-05", reminderEnabled: true },
    ],
  };
  const screen = render(<MedicalCareRoutineModal visible editingRoutine={routine} onSave={jest.fn()} onClose={jest.fn()} />);

  expect(screen.getByText(new RegExp(` · ${label}$`))).toBeTruthy();
  fireEvent.press(screen.getByText("edit-icon"));
  expect(screen.getByRole("button", { name: label, selected: true })).toBeTruthy();
});
