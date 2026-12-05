// The native date and time pickers speak the app's language, not the phone's, and the time wheel keeps a 24-hour clock.
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";
import DateField from "./DateField";
import TimeField from "./TimeField";

let mockLang;
jest.mock("react-i18next", () => ({
  // t() follows mockLang too, so the field's own copy (dialog buttons, placeholder) is checked per language.
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(mockLang === "es" ? "es" : "en").useTranslation(),
  getI18n: () => ({ language: mockLang }),
}));
jest.mock("@react-native-community/datetimepicker", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: (props) => <View {...props} /> };
});
jest.mock("lucide-react-native", () => ({ Calendar: () => null, Clock: () => null }));

const pickerOf = (Field, props) => {
  const s = render(<Field testID="field" onChange={jest.fn()} {...props} />);
  fireEvent.press(s.getByTestId("field"));
  return s.getByTestId("field-picker");
};

test.each([
  ["es", "es-AR"],
  ["en", "en-GB"],
])("(%s) the calendar uses %s", (lang, locale) => {
  mockLang = lang;
  expect(pickerOf(DateField, { value: "2025-04-21" }).props.locale).toBe(locale);
});

test.each(["es", "en"])("(%s) the time wheel is in that language and 24-hour", (lang) => {
  mockLang = lang;
  const { locale } = pickerOf(TimeField, { value: "20:30" }).props;
  expect(locale.startsWith(`${lang}-`)).toBe(true);
  const hour = new Intl.DateTimeFormat(locale, { hour: "numeric" });
  expect(hour.resolvedOptions().hourCycle).toBe("h23");
});

// Android's native dialogs ignore `locale` (they follow the phone's language, F-18): the buttons are the
// part we control, so they carry the app language and brand coral; the time dialog is forced to 24 h
// (without is24Hour it followed the phone and showed AM/PM while the field reads "20:30").
test.each([
  ["es", "Aceptar", "Cancelar"],
  ["en", "OK", "Cancel"],
])("(%s) Android dialog buttons are in the app language, brand coral", (lang, ok, cancel) => {
  mockLang = lang;
  const { COLORS } = require("@/constants/theme");
  for (const [Field, value] of [[DateField, "2025-04-21"], [TimeField, "20:30"]]) {
    const p = pickerOf(Field, { value }).props;
    expect(p.positiveButton).toEqual({ label: ok, textColor: COLORS.coral });
    expect(p.negativeButton).toEqual({ label: cancel, textColor: COLORS.coral });
  }
});

test("the time dialog is 24-hour on Android", () => {
  mockLang = "es";
  expect(pickerOf(TimeField, { value: "20:30" }).props.is24Hour).toBe(true);
});

test("(es) the closed fields are buttons labelled with the shown value / placeholder", () => {
  mockLang = "es";
  const d = render(<DateField testID="d" onChange={jest.fn()} />).getByTestId("d");
  expect(d.props.accessibilityRole).toBe("button");
  expect(d.props.accessibilityLabel).toBe("Elegí una fecha");
  const tf = render(<TimeField testID="t" value="07:05" onChange={jest.fn()} />).getByTestId("t");
  expect(tf.props.accessibilityLabel).toBe("07:05");
});
