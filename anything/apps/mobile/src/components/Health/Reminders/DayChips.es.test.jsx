// Night run 2 (R2-F-06): weekday chips showed English "Mon…Sun" in Spanish; they also had no role/state.
import React from "react";
import { render } from "@testing-library/react-native";

jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en").useTranslation(),
}));

import DayChips from "./DayChips";
import CustomDaysSelector from "./CustomDaysSelector";

afterAll(() => {
  delete global.__lang;
});

test.each([
  ["es", ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"]],
  ["en", ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]],
])("DayChips and CustomDaysSelector use the app language (%s), Monday first, with checked state", (lang, labels) => {
  global.__lang = lang;
  const chips = render(<DayChips value={[0]} onChange={jest.fn()} />);
  labels.forEach((l) => expect(chips.getByText(l)).toBeTruthy());
  expect(chips.getAllByRole("checkbox")[0].props.accessibilityState).toEqual({ checked: true });
  chips.unmount();

  const custom = render(<CustomDaysSelector selectedDays={[6]} onToggleDay={jest.fn()} />);
  labels.forEach((l) => expect(custom.getByText(l)).toBeTruthy());
  const boxes = custom.getAllByRole("checkbox");
  expect(boxes[6].props.accessibilityState).toEqual({ checked: true });
});

test("single-select chips are radios", () => {
  global.__lang = "en";
  const { getAllByRole } = render(<DayChips value={[2]} onChange={jest.fn()} multiSelect={false} />);
  expect(getAllByRole("radio")).toHaveLength(7);
});
