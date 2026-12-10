// A treatment a vet sent (Tats, Dec 2026): the owner accepts or declines it, never edits it. Every field is shown as
// the vet sent it, with no input to change it; the phone's alerts stay the owner's. An own med stays fully editable.
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en").useTranslation(),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@/components/KeyboardSafeSheet", () => {
  const { View } = require("react-native");
  return ({ visible, header, children, footer }) =>
    visible ? (
      <View>
        {typeof header === "function" ? header({ requestClose: () => {} }) : header}
        {children}
        {typeof footer === "function" ? footer({ requestClose: () => {} }) : footer}
      </View>
    ) : null;
});
jest.mock("@/hooks/useFormBaseline", () => () => false);
jest.mock("@/components/DateField", () => {
  const { TextInput } = require("react-native");
  return ({ value, onChange }) => <TextInput testID="date-field" value={value} onChangeText={onChange} />;
});
jest.mock("@/components/TimeField", () => {
  const { TextInput } = require("react-native");
  return ({ value, onChange }) => <TextInput testID="time-field" value={value} onChangeText={onChange} />;
});

import MedicationRoutineModal from "./MedicationRoutineModal";

const vetRoutine = {
  id: "7",
  petId: "2",
  type: "medication",
  isActive: true,
  medicationName: "Amoxicilina",
  dose: "250 mg",
  frequency: "twice_daily",
  times: ["08:00", "20:00"],
  startDate: "2026-12-01",
  endDate: "2026-12-10",
  prescribedBy: "Veterinaria Krauss",
  carePlanId: 4,
  instructions: "Con comida",
  notes: "Con comida",
  notificationEnabled: true,
  timeSensitive: true,
};

describe.each(["en", "es"])("vet-prescribed medication (%s)", (lang) => {
  const dict = require(`@/i18n/locales/${lang}.json`);
  beforeEach(() => {
    global.__lang = lang;
  });

  it("shows every field read-only and has no input to edit it", () => {
    const api = render(<MedicationRoutineModal visible editingRoutine={vetRoutine} onSave={jest.fn()} onClose={jest.fn()} />);
    expect(api.getByTestId("medication-vet-locked")).toBeTruthy();
    expect(api.getByText(dict.carePlans.vetLockedAll)).toBeTruthy();
    expect(api.getByText("Amoxicilina")).toBeTruthy();
    expect(api.getByText("250 mg")).toBeTruthy();
    expect(api.getByText("08:00 · 20:00")).toBeTruthy();
    // The routine's notes are a copy of the vet's instructions at acceptance: shown once.
    expect(api.getAllByText("Con comida")).toHaveLength(1);
    expect(api.queryAllByTestId("time-field")).toHaveLength(0);
    expect(api.queryAllByTestId("date-field")).toHaveLength(0);
    expect(api.queryByLabelText(dict.routinesUi.medication.instructions)).toBeNull();
    expect(api.queryByLabelText(dict.routinesUi.medication.notesOptional)).toBeNull();
    // The alerts are still the owner's.
    expect(api.getByLabelText(dict.routinesUi.medication.reminderEnabled)).toBeTruthy();
  });

  it("an owner's own med stays editable", () => {
    const own = { ...vetRoutine, carePlanId: null, prescribedBy: "Dr. Reyes" };
    const api = render(<MedicationRoutineModal visible editingRoutine={own} onSave={jest.fn()} onClose={jest.fn()} />);
    expect(api.queryByTestId("medication-vet-locked")).toBeNull();
    expect(api.getByLabelText(dict.routinesUi.medication.instructions)).toBeTruthy();
    expect(api.getAllByTestId("time-field")).toHaveLength(2);
  });
});
