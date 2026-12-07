// R5-1-12 (night 7): a care item's name was saved with the spaces typed around it.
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

const es = require("@/i18n/locales/es.json");

it("an edited item name is saved trimmed", () => {
  const routine = {
    id: "100",
    petId: "42",
    type: "medical_care",
    medicalCareItems: [
      { id: "item1", type: "other", name: "Limpieza", frequency: "monthly", times: ["09:00"], nextDue: "2026-12-05", reminderEnabled: true },
    ],
  };
  const screen = render(<MedicalCareRoutineModal visible editingRoutine={routine} onSave={jest.fn()} onClose={jest.fn()} />);
  fireEvent.press(screen.getByText("edit-icon"));
  fireEvent.changeText(screen.getByDisplayValue("Limpieza"), "  Limpieza de oídos ñ  ");
  fireEvent.press(screen.getByText(es.routinesUi.medicalCare.saveItem));
  // Identity normalizer: the default one trims, which would hide the bug.
  const raw = { normalizer: (s) => s };
  expect(screen.getByText("Limpieza de oídos ñ", raw)).toBeTruthy();
  expect(screen.queryByText("  Limpieza de oídos ñ  ", raw)).toBeNull();
});
