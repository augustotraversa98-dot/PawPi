// Night run 2 (area I): switches say what they switch (Spanish), choices expose which one is selected, and the
// "max dogs" chips are 44dp tall.
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";
import { Switch, StyleSheet } from "react-native";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("expo-image", () => ({ Image: () => null }));
const mockSetCurrentPet = jest.fn();
jest.mock("@/hooks/usePetProfile", () => ({
  usePetProfile: () => ({ data: [{ id: 1, name: "Rex" }, { id: 2, name: "Luna" }], isLoading: false, isError: false }),
  useCurrentPet: () => ({ data: { id: 1, name: "Rex" }, setCurrentPet: mockSetCurrentPet }),
}));

import ReminderSettings from "@/components/Health/Reminders/ReminderSettings";
import SocialWalkSettings from "@/components/Health/Reminders/SocialWalkSettings";
import { PetPickerSheet } from "@/components/Pets/PetPickerSheet";

const es = require("@/i18n/locales/es.json");

test("routine reminder switches are labelled in Spanish", () => {
  const { UNSAFE_getAllByType } = render(
    <ReminderSettings reminderEnabled timeSensitive={false} onReminderEnabledChange={() => {}} onTimeSensitiveChange={() => {}} />,
  );
  expect(UNSAFE_getAllByType(Switch).map((s) => s.props.accessibilityLabel)).toEqual([
    es.routinesUi.reminderSettings.reminderEnabled,
    es.routinesUi.reminderSettings.timeSensitive,
  ]);
});

test("social walk: visibility + max dogs are radios with state; chips are >= 44dp; the approval switch is labelled", () => {
  const onChange = jest.fn();
  const screen = render(
    <SocialWalkSettings walk={{ socialWalkEnabled: true, visibility: "friends_only", maxPets: 3, approvalRequired: true }} onChange={onChange} />,
  );
  const selected = screen.getAllByRole("radio").filter((r) => r.props.accessibilityState?.selected);
  expect(selected).toHaveLength(2); // friends_only + 3
  const chip = screen.getByLabelText(`${es.socialWalkSettings.maxPets} 4`);
  expect(StyleSheet.flatten(chip.props.style).minHeight).toBeGreaterThanOrEqual(44);
  fireEvent.press(chip);
  expect(onChange).toHaveBeenCalledWith("maxPets", 4);
  expect(screen.UNSAFE_getByType(Switch).props.accessibilityLabel).toBe(es.socialWalkSettings.approvalRequired);
});

test("dog picker: rows are radios with the active dog selected; the backdrop is a labelled close button", () => {
  const screen = render(<PetPickerSheet visible onClose={() => {}} onAddDog={() => {}} />);
  const rex = screen.getByText("Rex");
  let row = rex;
  while (row && row.props.accessibilityRole !== "radio") row = row.parent;
  expect(row.props.accessibilityState).toEqual({ selected: true });
  expect(screen.getByLabelText(es.common.close)).toBeTruthy();
});
