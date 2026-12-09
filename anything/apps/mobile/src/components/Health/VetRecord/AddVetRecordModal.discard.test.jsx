// F-17 (Android QA): pressing Back (Modal onRequestClose) or the X on a FILLED vet-record form used
// to close it and lose what was typed with no warning. Now it asks first; an untouched form still
// closes at once. EN + ES, long text.
import React from "react";
import { Alert, Modal } from "react-native";
import { render, fireEvent } from "@testing-library/react-native";
import { AddVetRecordModal } from "./AddVetRecordModal";

const mockLangRef = { current: "en" };
jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(mockLangRef.current).useTranslation(),
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@/components/DateField", () => () => null);
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { ScrollView } = require("react-native");
  return ({ inPageSheet, ...props }) => <ScrollView {...props} />;
});

beforeEach(() => {
  mockLangRef.current = "en";
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const setup = () => {
  const onClose = jest.fn();
  const s = render(<AddVetRecordModal visible recordType="allergy" petId={7} onClose={onClose} />);
  const back = () => s.UNSAFE_getByType(Modal).props.onRequestClose();
  return { ...s, onClose, back };
};

test("an untouched form closes on Back without asking", () => {
  const { back, onClose } = setup();
  back();
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
});

test.each([
  ["en", "Allergen", "Discard changes?", "Keep editing", "Discard"],
  ["es", "Alérgeno", "¿Descartar cambios?", "Seguir editando", "Descartar"],
])("(%s) a filled form asks before discarding on Back and on the X", (lang, placeholder, title, keep, discard) => {
  mockLangRef.current = lang;
  const { getByPlaceholderText, getByTestId, back, onClose } = setup();
  fireEvent.changeText(getByPlaceholderText(placeholder), "Pollo ".repeat(60));

  back();
  expect(onClose).not.toHaveBeenCalled();
  let [t, , buttons] = Alert.alert.mock.calls.at(-1);
  expect(t).toBe(title);
  expect(buttons.map((b) => b.text)).toEqual([keep, discard]);
  // "Keep editing" leaves the form (and the text) in place.
  expect(buttons[0].onPress).toBeUndefined();
  expect(getByPlaceholderText(placeholder).props.value).toContain("Pollo");

  fireEvent.press(getByTestId("add-vet-record-close"));
  [, , buttons] = Alert.alert.mock.calls.at(-1);
  buttons.find((b) => b.style === "destructive").onPress();
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("the close button has a 44pt touch target and a button role", () => {
  const { getByTestId } = setup();
  const x = getByTestId("add-vet-record-close");
  expect(x.props.accessibilityRole).toBe("button");
  expect(x.props.hitSlop).toEqual({ top: 11, bottom: 11, left: 11, right: 11 });
});

// Android pass D-11: severity chips are radios with a selected state and a >=44dp target (Spanish).
test("(es) severity chips expose role, selected state and a 44dp target", () => {
  mockLangRef.current = "es";
  const { StyleSheet } = require("react-native");
  const { getByTestId, getAllByRole } = setup();
  expect(getAllByRole("radio")).toHaveLength(3);
  const mild = getByTestId("vet-record-chip-severity-Mild");
  expect(mild.props.accessibilityState).toEqual(expect.objectContaining({ selected: false }));
  expect(StyleSheet.flatten(mild.props.style).minHeight).toBeGreaterThanOrEqual(44);
  fireEvent.press(mild);
  expect(getByTestId("vet-record-chip-severity-Mild").props.accessibilityState).toEqual(
    expect.objectContaining({ selected: true }),
  );
});

// Night run 2 (R2-E): two taps on Save in the same frame post the record once.
test("a same-frame double tap on Save posts once", () => {
  const { act } = require("@testing-library/react-native");
  global.fetch = jest.fn(() => new Promise(() => {}));
  const { getByPlaceholderText, UNSAFE_root } = setup();
  fireEvent.changeText(getByPlaceholderText("Allergen"), "Chicken");
  const save = UNSAFE_root.findAll(
    (n) => n.props.testID === "vet-record-save" && typeof n.props.onPress === "function",
  )[0];
  act(() => {
    save.props.onPress();
    save.props.onPress();
  });
  expect(global.fetch).toHaveBeenCalledTimes(1);
});
