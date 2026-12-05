// Night run 2 (R2-F-07): routine type sheet — 44px close, bottom inset (edge-to-edge Android modals),
// type options as buttons; heads-up card buttons announce as buttons and are 44px tall. EN + ES.
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";
import { StyleSheet } from "react-native";

jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en").useTranslation(),
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 48, left: 0, right: 0 }) }));

import RoutineTypeSelector from "./RoutineTypeSelector";
import HeadsUpReminderCard from "./HeadsUpReminderCard";

describe.each(["en", "es"])("%s", (lang) => {
  beforeEach(() => {
    global.__lang = lang;
  });
  afterAll(() => {
    delete global.__lang;
  });
  const catalog = require(`@/i18n/locales/${lang}.json`);

  test("RoutineTypeSelector: 44px close, options are buttons, list clears the nav bar", () => {
    const onClose = jest.fn();
    const onSelectType = jest.fn();
    const { getByLabelText, getAllByRole, UNSAFE_getByType } = render(
      <RoutineTypeSelector visible onClose={onClose} onSelectType={onSelectType} />,
    );
    const close = getByLabelText(catalog.common.close);
    expect(StyleSheet.flatten(close.props.style).width).toBe(44);
    fireEvent.press(close);
    expect(onClose).toHaveBeenCalled();
    expect(getAllByRole("button").length).toBeGreaterThan(2);
    const sv = UNSAFE_getByType(require("react-native").ScrollView);
    expect(StyleSheet.flatten(sv.props.contentContainerStyle).paddingBottom).toBe(16 + 48);
  });

  test("HeadsUpReminderCard: close/edit are 44px buttons", () => {
    const onClose = jest.fn();
    const onEdit = jest.fn();
    const reminder = {
      id: "r1",
      type: "medical_care",
      title: "Vacuna antirrábica",
      scheduledAt: new Date(Date.now() + 3 * 86400000).toISOString(),
    };
    const { getAllByRole } = render(
      <HeadsUpReminderCard reminder={reminder} now={new Date()} onClose={onClose} onEdit={onEdit} />,
    );
    const buttons = getAllByRole("button");
    expect(buttons).toHaveLength(2);
    buttons.forEach((b) => expect(StyleSheet.flatten(b.props.style).minHeight).toBe(44));
    fireEvent.press(buttons[0]);
    expect(onClose).toHaveBeenCalled();
  });
});
