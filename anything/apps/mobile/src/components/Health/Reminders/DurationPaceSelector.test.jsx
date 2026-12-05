// R3-5-07 — the walk pace choices showed the raw stored value ("relaxed", capitalized by style) in every
// language. Now translated (EN + ES), radios with the selected state, 44pt tall; the stored value is unchanged.
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en").useTranslation(),
}));

import DurationPaceSelector from "./DurationPaceSelector";

afterEach(() => {
  delete global.__lang;
});

describe.each([
  ["en", ["Relaxed", "Normal", "Active"]],
  ["es", ["Relajado", "Normal", "Activo"]],
])("pace choices (%s)", (lang, labels) => {
  test("translated radios; tapping one sends the stored value", () => {
    global.__lang = lang;
    const onPaceChange = jest.fn();
    const screen = render(
      <DurationPaceSelector durationMinutes={30} pace="normal" onDurationChange={jest.fn()} onPaceChange={onPaceChange} />,
    );
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(3);
    labels.forEach((label) => expect(screen.getByRole("radio", { name: label })).toBeTruthy());
    expect(screen.queryByText("relaxed")).toBeNull();
    expect(screen.getByRole("radio", { name: labels[1] }).props.accessibilityState).toMatchObject({ selected: true });
    fireEvent.press(screen.getByRole("radio", { name: labels[0] }));
    expect(onPaceChange).toHaveBeenCalledWith("relaxed");
  });
});
