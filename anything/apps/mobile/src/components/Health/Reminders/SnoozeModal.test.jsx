// Round-1 E-10: 44px close, scrollable options at large font sizes, tap-outside closes, brand tokens, EN + ES.
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";
import { StyleSheet } from "react-native";

jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en").useTranslation(),
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 34, left: 0, right: 0 }) }));

import SnoozeModal from "./SnoozeModal";
import { SNOOZE_OPTIONS } from "@/data/remindersData";

const reminder = { id: "r1", title: "Paseo de la mañana con un título muy, muy largo para Mango", description: "" };

describe.each(["en", "es"])("SnoozeModal (%s)", (lang) => {
  beforeEach(() => {
    global.__lang = lang;
    // Morning: every option, "Tonight" included, is offered (it is left out from 19:00, see below).
    jest.useFakeTimers({ now: new Date(2026, 5, 10, 10, 0, 0) });
  });
  afterEach(() => {
    jest.useRealTimers();
  });
  afterAll(() => {
    delete global.__lang;
  });

  const setup = () => {
    const onClose = jest.fn();
    const onSelect = jest.fn();
    const utils = render(<SnoozeModal visible reminder={reminder} onClose={onClose} onSelect={onSelect} />);
    return { ...utils, onClose, onSelect };
  };

  test("close button is at least 44x44 and closes", () => {
    const { getByLabelText, onClose } = setup();
    const catalog = require(`@/i18n/locales/${lang}.json`);
    const close = getByLabelText(catalog.common.close);
    const style = StyleSheet.flatten(close.props.style);
    expect(style.width).toBeGreaterThanOrEqual(44);
    expect(style.height).toBeGreaterThanOrEqual(44);
    fireEvent.press(close);
    expect(onClose).toHaveBeenCalled();
  });

  test("shows translated header/cancel; options are buttons; picking one selects and closes", () => {
    const { getByText, getAllByRole, onSelect, onClose } = setup();
    const catalog = require(`@/i18n/locales/${lang}.json`);
    expect(getByText(catalog.routinesUi.snooze.snoozeReminder)).toBeTruthy();
    expect(getByText(catalog.routinesUi.snooze.cancel)).toBeTruthy();
    // close + every option + cancel
    expect(getAllByRole("button").length).toBe(SNOOZE_OPTIONS.length + 2);
    fireEvent.press(getByText(SNOOZE_OPTIONS[0].label));
    expect(onSelect).toHaveBeenCalledWith(SNOOZE_OPTIONS[0]);
    expect(onClose).toHaveBeenCalled();
  });

  test("tapping outside the sheet closes it; content is in a ScrollView", () => {
    const { getByTestId, UNSAFE_getByType, onClose } = setup();
    fireEvent.press(getByTestId("snooze-backdrop"));
    expect(onClose).toHaveBeenCalled();
    expect(UNSAFE_getByType(require("react-native").ScrollView)).toBeTruthy();
  });
});

test("renders nothing without a reminder", () => {
  const { toJSON } = render(<SnoozeModal visible reminder={null} onClose={jest.fn()} onSelect={jest.fn()} />);
  expect(toJSON()).toBeNull();
});

describe("SnoozeModal offers only choices that make sense now", () => {
  afterEach(() => jest.useRealTimers());

  test("from 19:00 'Tonight' is not offered (it would be under an hour away, or tomorrow night)", () => {
    jest.useFakeTimers({ now: new Date(2026, 5, 10, 19, 30, 0) });
    const { queryByText, getByText } = render(
      <SnoozeModal visible reminder={reminder} onClose={jest.fn()} onSelect={jest.fn()} />,
    );
    const tonight = SNOOZE_OPTIONS.find((o) => o.value === "tonight");
    const tomorrow = SNOOZE_OPTIONS.find((o) => o.value === "tomorrow");
    expect(queryByText(tonight.label)).toBeNull();
    expect(getByText(tomorrow.label)).toBeTruthy();
  });
});
