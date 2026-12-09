// R2-D-22 (night 7): Back / X on a filled manual walk log reset it without asking. It now asks
// "Discard changes?" first (useDiscardGuard); an untouched log or the quick-choice step closes at once.
import React from "react";
import { Alert } from "react-native";
import { render, fireEvent } from "@testing-library/react-native";

jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: ({ children }) => <View>{children}</View> };
});
jest.mock("@/hooks/useHealthTracking", () => ({ useLogWalk: () => ({ mutateAsync: jest.fn(), isPending: false }) }));
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ data: { id: 7, name: "Mango" } }) }));
jest.mock("./WalkTrackingSettings", () => () => null);
jest.mock("./StartWalkModal", () => () => null);
jest.mock("./PostWalkFeedbackModal", () => () => null);

import WalkActivityModal from "./WalkActivityModal";

let alertSpy;
beforeEach(() => {
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => alertSpy.mockRestore());

const es = require("@/i18n/locales/es.json");

test("quick-choice step closes at once", () => {
  const onClose = jest.fn();
  const { getByLabelText } = render(<WalkActivityModal visible onClose={onClose} />);
  fireEvent.press(getByLabelText(es.common.close));
  expect(alertSpy).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("an untouched manual log closes at once", () => {
  const onClose = jest.fn();
  const { getByLabelText, getByText } = render(<WalkActivityModal visible onClose={onClose} />);
  fireEvent.press(getByText(es.trackers.walk.logManually));
  fireEvent.press(getByLabelText(es.common.close));
  expect(alertSpy).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("a typed note asks before discarding; Keep editing keeps it, Discard closes", () => {
  const onClose = jest.fn();
  const { getByLabelText, getByText } = render(<WalkActivityModal visible onClose={onClose} />);
  fireEvent.press(getByText(es.trackers.walk.logManually));
  fireEvent.changeText(getByLabelText(es.trackers.walk.notesLabel), "Tiró de la correa 🐕 ñ");
  fireEvent.press(getByLabelText(es.common.close));
  expect(onClose).not.toHaveBeenCalled();
  expect(alertSpy).toHaveBeenCalledTimes(1);
  const [title, , buttons] = alertSpy.mock.calls[0];
  expect(title).toBe(es.leftoverUi.discardTitle);
  buttons[0].onPress(); // Keep editing
  expect(onClose).not.toHaveBeenCalled();
  expect(getByLabelText(es.trackers.walk.notesLabel).props.value).toBe("Tiró de la correa 🐕 ñ");
  fireEvent.press(getByLabelText(es.common.close));
  alertSpy.mock.calls[1][2][1].onPress(); // Discard
  expect(onClose).toHaveBeenCalledTimes(1);
});
