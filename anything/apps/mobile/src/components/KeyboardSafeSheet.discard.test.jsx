// Opt-in discard guard on the shared form shells (generalised from the #951 Vet Record guard, F-17).
// Android hardware Back on a Modal = onRequestClose. With `isDirty` a filled form asks before it is
// thrown away; untouched forms close at once; `busy` (save in flight) ignores Back; no `isDirty` =
// the old pass-through behaviour. EN + ES.
import React from "react";
import { Alert, Modal, Text, TouchableOpacity } from "react-native";
import { render, fireEvent } from "@testing-library/react-native";

const mockLangRef = { current: "en" };
jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(mockLangRef.current).useTranslation(),
}));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));

import KeyboardSafeSheet from "./KeyboardSafeSheet";
import KeyboardSafeFormModal from "./KeyboardSafeFormModal";

beforeEach(() => {
  mockLangRef.current = "en";
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const back = (s) => s.UNSAFE_getByType(Modal).props.onRequestClose();
const lastButtons = () => Alert.alert.mock.calls.at(-1)[2];

function sheet(props) {
  const onRequestClose = jest.fn();
  const s = render(
    <KeyboardSafeSheet
      visible
      onRequestClose={onRequestClose}
      header={({ requestClose }) => (
        <TouchableOpacity testID="x" onPress={requestClose}>
          <Text>X</Text>
        </TouchableOpacity>
      )}
      {...props}
    >
      <Text>body</Text>
    </KeyboardSafeSheet>,
  );
  return { ...s, onRequestClose };
}

describe("KeyboardSafeSheet isDirty", () => {
  test("without isDirty, Back calls onRequestClose directly (no prompt)", () => {
    const s = sheet({});
    back(s);
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(s.onRequestClose).toHaveBeenCalledTimes(1);
    fireEvent.press(s.getByTestId("x"));
    expect(s.onRequestClose).toHaveBeenCalledTimes(2);
  });

  // Android QA 2026-12-12 (R2-01/R2-04): with the keyboard up, Back only hides the keyboard; the next Back closes/asks.
  test("Back with the keyboard up hides the keyboard first, then the next Back asks", () => {
    const { Keyboard } = require("react-native");
    const visible = jest.spyOn(Keyboard, "isVisible").mockReturnValue(true);
    const dismiss = jest.spyOn(Keyboard, "dismiss").mockImplementation(() => {});
    const s = sheet({ isDirty: true });
    back(s);
    expect(dismiss).toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(s.onRequestClose).not.toHaveBeenCalled();
    visible.mockReturnValue(false);
    back(s);
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    visible.mockRestore();
    dismiss.mockRestore();
  });

  test("an untouched form (isDirty false) closes without asking", () => {
    const s = sheet({ isDirty: false });
    back(s);
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(s.onRequestClose).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["en", "Discard changes?", "Keep editing", "Discard"],
    ["es", "¿Descartar cambios?", "Seguir editando", "Descartar"],
  ])("(%s) a dirty form asks on Back and on the X; Keep editing stays, Discard closes", (lang, title, keep, discard) => {
    mockLangRef.current = lang;
    const s = sheet({ isDirty: true });
    back(s);
    expect(s.onRequestClose).not.toHaveBeenCalled();
    expect(Alert.alert.mock.calls[0][0]).toBe(title);
    expect(lastButtons().map((b) => b.text)).toEqual([keep, discard]);
    lastButtons()[0].onPress();
    expect(s.onRequestClose).not.toHaveBeenCalled();

    fireEvent.press(s.getByTestId("x"));
    expect(Alert.alert).toHaveBeenCalledTimes(2);
    lastButtons().find((b) => b.style === "destructive").onPress();
    expect(s.onRequestClose).toHaveBeenCalledTimes(1);
  });

  test("Back pressed twice quickly shows one prompt, not two", () => {
    const s = sheet({ isDirty: () => true });
    back(s);
    back(s);
    expect(Alert.alert).toHaveBeenCalledTimes(1);
  });

  test("busy (a save in flight) ignores Back", () => {
    const s = sheet({ isDirty: true, busy: true });
    back(s);
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(s.onRequestClose).not.toHaveBeenCalled();
  });
});

describe("KeyboardSafeFormModal", () => {
  const form = (props) => {
    const onClose = jest.fn();
    const onCtaPress = jest.fn();
    const s = render(
      <KeyboardSafeFormModal visible title="T" onClose={onClose} onCtaPress={onCtaPress} {...props}>
        <Text>fields</Text>
      </KeyboardSafeFormModal>,
    );
    return { ...s, onClose, onCtaPress };
  };

  test("(es) the default CTA label is translated, not a hardcoded English 'Save'", () => {
    mockLangRef.current = "es";
    expect(form({}).getByText("Guardar")).toBeTruthy();
  });

  test("the X has a 44pt target and goes through the guard when dirty", () => {
    const s = form({ isDirty: true });
    const x = s.getByTestId("keyboard-form-close");
    expect(x.props.hitSlop).toEqual({ top: 4, bottom: 4, left: 4, right: 4 });
    fireEvent.press(x);
    expect(s.onClose).not.toHaveBeenCalled();
    lastButtons().find((b) => b.style === "destructive").onPress();
    expect(s.onClose).toHaveBeenCalledTimes(1);
    back(s);
    expect(Alert.alert).toHaveBeenCalledTimes(2);
  });

  test("busy disables the CTA (no double submit) and ignores Back", () => {
    const s = form({ isDirty: true, busy: true });
    const cta = s.getByTestId("keyboard-form-cta");
    expect(cta.props.accessibilityState).toEqual(expect.objectContaining({ disabled: true, busy: true }));
    fireEvent.press(cta);
    expect(s.onCtaPress).not.toHaveBeenCalled();
    back(s);
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(s.onClose).not.toHaveBeenCalled();
  });

  test("without isDirty the X still closes at once", () => {
    const s = form({});
    fireEvent.press(s.getByTestId("keyboard-form-close"));
    expect(s.onClose).toHaveBeenCalledTimes(1);
  });
});

describe("KeyboardSafeSheet onBackPress (R7-2-03)", () => {
  test("Back closes the inner layer first when onBackPress returns true; the sheet stays", () => {
    const onBackPress = jest.fn(() => true);
    const s = sheet({ onBackPress, isDirty: true });
    back(s);
    expect(onBackPress).toHaveBeenCalledTimes(1);
    expect(s.onRequestClose).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  test("onBackPress returning false falls through to the guarded close", () => {
    const s = sheet({ onBackPress: () => false, isDirty: true });
    back(s);
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    const s2 = sheet({ onBackPress: () => false });
    back(s2);
    expect(s2.onRequestClose).toHaveBeenCalledTimes(1);
  });

  test("the header X never goes through onBackPress", () => {
    const onBackPress = jest.fn(() => true);
    const s = sheet({ onBackPress });
    fireEvent.press(s.getByTestId("x"));
    expect(onBackPress).not.toHaveBeenCalled();
    expect(s.onRequestClose).toHaveBeenCalledTimes(1);
  });
});
