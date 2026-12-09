// Medication routine form (reminders & health audit, Dec 2026):
//  • "Twice daily" and "Every 12 hours" were two buttons for the same schedule: one is left; stored
//    "every_12_hours" rows open as "Twice daily";
//  • tapping the choice already selected keeps the times the person set;
//  • an end date can be removed again (back to an ongoing medicine) and is saved as cleared;
//  • an end date before the start date is caught instead of saving a medicine that never reminds.
import React from "react";
import { Alert } from "react-native";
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

const editing = (over = {}) => ({
  id: "7",
  petId: "2",
  type: "medication",
  isActive: true,
  medicationName: "Apoquel",
  dose: "16 mg",
  frequency: "daily",
  times: ["21:00"],
  startDate: "2026-06-01",
  endDate: "2026-06-20",
  notificationEnabled: true,
  timeSensitive: true,
  ...over,
});

describe.each(["en", "es"])("MedicationRoutineModal (%s)", (lang) => {
  const L = require(`@/i18n/locales/${lang}.json`).routinesUi;
  beforeEach(() => {
    global.__lang = lang;
    jest.spyOn(Alert, "alert").mockImplementation(() => {});
  });
  afterEach(() => {
    delete global.__lang;
    jest.restoreAllMocks();
  });

  const setup = (routine) => {
    const onSave = jest.fn();
    const utils = render(
      <MedicationRoutineModal visible onClose={jest.fn()} onSave={onSave} editingRoutine={routine} petName="Mango" />,
    );
    return { ...utils, onSave };
  };

  test("one 'twice a day' choice; a stored every-12-hours medicine opens as it", () => {
    const { queryByText, getByRole, getAllByTestId } = setup(editing({ frequency: "every_12_hours", times: ["08:00", "20:00"] }));
    expect(queryByText(L.medication.every12Hours)).toBeNull();
    expect(getByRole("button", { name: L.medication.twiceDaily }).props.accessibilityState).toEqual({ selected: true });
    expect(getAllByTestId("time-field").map((f) => f.props.value)).toEqual(["08:00", "20:00"]);
  });

  test("tapping the selected choice keeps the custom times", () => {
    const { getByText, getAllByTestId, onSave } = setup(editing({ frequency: "twice_daily", times: ["07:30", "19:30"] }));
    fireEvent.press(getByText(L.medication.twiceDaily));
    expect(getAllByTestId("time-field").map((f) => f.props.value)).toEqual(["07:30", "19:30"]);
    fireEvent.press(getByText(L.shared.saveChanges));
    expect(onSave.mock.calls[0][0].times).toEqual(["07:30", "19:30"]);
  });

  test("the end date can be removed and is saved as cleared (ongoing)", () => {
    const { getByText, queryByText, onSave } = setup(editing());
    fireEvent.press(getByText(L.medication.noEndDate));
    expect(queryByText(L.medication.noEndDate)).toBeNull();
    fireEvent.press(getByText(L.shared.saveChanges));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0].endDate).toBe("");
  });

  test("an end date before the start date is not saved", () => {
    const { getByText, onSave } = setup(editing({ startDate: "2026-06-10", endDate: "2026-06-01" }));
    fireEvent.press(getByText(L.shared.saveChanges));
    expect(onSave).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith(L.medication.endDate, L.medication.endBeforeStart);
  });
});
