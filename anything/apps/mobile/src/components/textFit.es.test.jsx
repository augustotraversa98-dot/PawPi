// R5-3 text-fit sweep: Spanish copy is 20–40% longer than English and Android users run font scale 1.3–2.0.
// In a flexDirection:"row" every child defaults to flexShrink: 0, so a label measured against the full row
// width pushes its icon / Switch off the edge. Jest has no layout engine, so these render the shared
// primitives with the real Spanish catalog and lock the style rules that let the label wrap instead.
// Real rendering at font scale 2.0 is "needs device".
import React from "react";
import { StyleSheet, Text, Switch } from "react-native";
import { render } from "@testing-library/react-native";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@react-native-community/datetimepicker", () => ({ __esModule: true, default: () => null }));

import { Button } from "./ui/Button";
import DateField from "./DateField";
import TimeField from "./TimeField";
import ReminderSettings from "./Health/Reminders/ReminderSettings";

const es = require("@/i18n/locales/es.json");
const flat = (node) => StyleSheet.flatten(node.props.style) || {};

test("Button: a long Spanish label next to its icon wraps (flexShrink) and stays centred", () => {
  const label = es.routinesUi.vetAppointment.addToPhoneCalendar; // "Agregar al calendario del teléfono"
  const { getByText } = render(<Button title={label} icon={<Text>+</Text>} onPress={() => {}} />);
  const style = flat(getByText(label));
  expect(style.flexShrink).toBe(1);
  expect(style.textAlign).toBe("center");
});

test("Button: a caller's textStyle can still override the label alignment", () => {
  const { getByText } = render(<Button title="OK" textStyle={{ textAlign: "left" }} onPress={() => {}} />);
  expect(flat(getByText("OK")).textAlign).toBe("left");
});

test.each([
  ["DateField", DateField, "2026-09-16"],
  ["TimeField", TimeField, "18:30"],
])("%s: the value can shrink so the trailing icon stays inside the field", (_n, Field, value) => {
  const { UNSAFE_getAllByType } = render(<Field value={value} onChange={() => {}} />);
  const style = flat(UNSAFE_getAllByType(Text)[0]);
  expect(style.flexShrink).toBe(1);
  expect(style.marginRight).toBeGreaterThan(0);
});

test("ReminderSettings: both Spanish labels shrink beside their Switch (never push it off screen)", () => {
  const { getByText, UNSAFE_getAllByType } = render(
    <ReminderSettings reminderEnabled timeSensitive={false} onReminderEnabledChange={() => {}} onTimeSensitiveChange={() => {}} />,
  );
  expect(UNSAFE_getAllByType(Switch)).toHaveLength(2);
  for (const label of [es.routinesUi.reminderSettings.reminderEnabled, es.routinesUi.reminderSettings.timeSensitive]) {
    const text = getByText(label);
    expect(flat(text).flexShrink).toBe(1);
    expect(text.props.allowFontScaling).not.toBe(false);
  }
});
