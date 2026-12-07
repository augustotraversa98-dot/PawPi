// Night run 2 (area G): the compose screen shows categories in the app language (R2-G-04) and asks
// before throwing away a half-written post on Back (R2-G-09).
import React from "react";
import { Alert } from "react-native";
import { render, fireEvent } from "@testing-library/react-native";

let mockCreate;
const mockListeners = {};
const mockNavigation = {
  addListener: jest.fn((name, fn) => {
    mockListeners[name] = fn;
    return () => delete mockListeners[name];
  }),
  dispatch: jest.fn(),
};
const mockBack = jest.fn();

jest.mock("expo-router", () => ({
  useRouter: () => ({ back: mockBack, push: jest.fn() }),
  useNavigation: () => mockNavigation,
  useLocalSearchParams: () => ({}),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/hooks/useForum", () => ({
  FORUM_CATEGORIES: ["All", "Health", "Food", "Training", "Behavior", "General"],
  useCreateThread: () => mockCreate,
}));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));

import ForumComposeScreen from "./forum-compose";

let alertSpy;
beforeEach(() => {
  mockCreate = { mutate: jest.fn(), isPending: false };
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  mockNavigation.dispatch.mockClear();
});
afterEach(() => alertSpy.mockRestore());

const leave = () => {
  const event = { preventDefault: jest.fn(), data: { action: { type: "GO_BACK" } } };
  mockListeners.beforeRemove(event);
  return event;
};

test("category chips are in Spanish, not the stored English value", () => {
  const { getByText, queryByText, getByTestId } = render(<ForumComposeScreen />);
  expect(getByText("Salud")).toBeTruthy();
  expect(queryByText("Health")).toBeNull();
  expect(getByTestId("compose-category-General").props.accessibilityState).toMatchObject({ selected: true });
});

test("leaving an empty form does not ask", () => {
  render(<ForumComposeScreen />);
  const event = leave();
  expect(event.preventDefault).not.toHaveBeenCalled();
  expect(alertSpy).not.toHaveBeenCalled();
});

test("leaving a half-written post asks; Descartar leaves", () => {
  const { getByTestId } = render(<ForumComposeScreen />);
  fireEvent.changeText(getByTestId("compose-body"), "¿Algún consejo? 🐕");
  const event = leave();
  expect(event.preventDefault).toHaveBeenCalled();
  expect(alertSpy.mock.calls[0][0]).toBe("¿Descartar los cambios?");
  const [keep, discard] = alertSpy.mock.calls[0][2];
  expect(keep.text).toBe("Seguir editando");
  discard.onPress();
  expect(mockNavigation.dispatch).toHaveBeenCalledWith({ type: "GO_BACK" });
});

test("a successful post leaves without the discard prompt", () => {
  const { getByTestId } = render(<ForumComposeScreen />);
  fireEvent.changeText(getByTestId("compose-title"), "Tirones con la correa");
  fireEvent.press(getByTestId("compose-submit"));
  mockCreate.mutate.mock.calls[0][1].onSuccess();
  expect(mockBack).toHaveBeenCalled();
  const event = leave();
  expect(event.preventDefault).not.toHaveBeenCalled();
});

test("R7-2-01: Back while the post is sending is ignored (no prompt, screen stays)", () => {
  mockCreate = { mutate: jest.fn(), isPending: true };
  const { getByTestId } = render(<ForumComposeScreen />);
  fireEvent.changeText(getByTestId("compose-title"), "Tirones con la correa");
  const event = leave();
  expect(event.preventDefault).toHaveBeenCalled();
  expect(alertSpy).not.toHaveBeenCalled();
});
