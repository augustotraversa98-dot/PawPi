// R6-2: routine forms are usable by name with VoiceOver / TalkBack — every field and switch has an accessible
// name (not just a placeholder that disappears once typed), and chips / collapsible headers expose their state.
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en").useTranslation(),
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

import MedicationRoutineModal from "./MedicationRoutineModal";
import ScheduleBlock, { scheduleFromItem } from "./ScheduleBlock";
import { ROUTINE_FREQUENCY } from "@/data/routinesData";

describe.each(["en", "es"])("%s", (lang) => {
  beforeEach(() => {
    global.__lang = lang;
  });
  afterAll(() => {
    delete global.__lang;
  });
  const c = require(`@/i18n/locales/${lang}.json`);
  const m = c.routinesUi.medication;

  test("MedicationRoutineModal: fields keep their visible label as name; switches are named", () => {
    const s = render(<MedicationRoutineModal visible onClose={jest.fn()} onSave={jest.fn()} petName="Mango" />);
    const name = s.getByLabelText(m.medicationName);
    fireEvent.changeText(name, "Apoquel");
    // still findable by the same name once it has text (a placeholder-only field would lose it)
    expect(s.getByLabelText(m.medicationName).props.value).toBe("Apoquel");
    expect(s.getByLabelText(m.dose)).toBeTruthy();
    expect(s.getByRole("switch", { name: m.reminderEnabled })).toBeTruthy();
    expect(s.getByRole("switch", { name: m.timeSensitive })).toBeTruthy();
  });

  test("MedicationRoutineModal: the chosen frequency is announced as selected", () => {
    const s = render(<MedicationRoutineModal visible onClose={jest.fn()} onSave={jest.fn()} petName="Mango" />);
    fireEvent.press(s.getByText(m.every12Hours));
    expect(s.getByRole("button", { name: new RegExp(m.every12Hours), selected: true })).toBeTruthy();
  });

  test("ScheduleBlock: frequency header exposes expanded, options expose selected", () => {
    const value = scheduleFromItem({ frequency: ROUTINE_FREQUENCY.WEEKLY, startDate: "2026-06-10", days: [2] });
    const s = render(<ScheduleBlock value={value} onChange={jest.fn()} />);
    const toggle = s.getByTestId("schedule-block-frequency-toggle");
    expect(toggle.props.accessibilityState).toEqual(expect.objectContaining({ expanded: false }));
    fireEvent.press(toggle);
    expect(s.getByTestId("schedule-block-frequency-toggle").props.accessibilityState).toEqual(
      expect.objectContaining({ expanded: true }),
    );
    expect(s.getAllByRole("button", { selected: true }).length).toBeGreaterThan(0);
  });
});
