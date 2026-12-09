// The post-walk sheet (round 2, area D): one save per walk, the walk's own pace preselected, Spanish notes stored in
// Spanish, and closing before saving asks first (the timed walk used to vanish).

import React from "react";
import { render, fireEvent, waitFor, act } from "@testing-library/react-native";
import { Alert } from "react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: ({ children }) => <View>{children}</View> };
});
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ data: { id: 7, name: "Mango" } }) }));

import PostWalkFeedbackModal from "./PostWalkFeedbackModal";

const walk = { startTime: new Date("2030-03-01T10:00:00Z"), durationMinutes: 25, pace: "active" };
let resolveFetch;

beforeEach(() => {
  jest.useFakeTimers();
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  jest.spyOn(global, "fetch").mockImplementation(
    () => new Promise((res) => (resolveFetch = () => res({ ok: true, json: async () => ({ id: 1 }) }))),
  );
});
afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

function renderSheet(props = {}) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const onClose = jest.fn();
  const onComplete = jest.fn();
  const ui = (p) => (
    <QueryClientProvider client={client}>
      <PostWalkFeedbackModal visible onClose={onClose} onComplete={onComplete} walkData={walk} {...p} />
    </QueryClientProvider>
  );
  const api = render(ui(props));
  return { ...api, onClose, onComplete, rerenderWith: (p) => api.rerender(ui(p)) };
}

test("two quick taps on 'Paseo normal' log the walk once", async () => {
  const { getByText } = renderSheet();
  fireEvent.press(getByText("Paseo normal"));
  fireEvent.press(getByText("Paseo normal"));
  await waitFor(() => expect(global.fetch).toHaveBeenCalled());
  await act(async () => {
    resolveFetch();
  });
  expect(global.fetch).toHaveBeenCalledTimes(1);
  const body = JSON.parse(global.fetch.mock.calls[0][1].body);
  expect(body.notes).toBe("Paseo normal"); // stored in the app language (was "Normal walk")
});

test("the detailed form starts from the walk's pace and stores Spanish notes", async () => {
  // Mounted with no walk (as in WalkCountdownCard / WalkActivityModal), then the timed walk arrives.
  const { getByText, rerenderWith } = renderSheet({ walkData: null, visible: false });
  rerenderWith({ walkData: walk, visible: true });
  fireEvent.press(getByText("Algo fue distinto"));
  fireEvent.press(getByText("Cojera o rigidez"));
  fireEvent.press(getByText("Guardar paseo"));
  fireEvent.press(getByText("Guardar paseo"));
  await waitFor(() => expect(global.fetch).toHaveBeenCalled());
  await act(async () => {
    resolveFetch();
  });
  expect(global.fetch).toHaveBeenCalledTimes(1);
  const body = JSON.parse(global.fetch.mock.calls[0][1].body);
  expect(body.pace).toBe("active"); // was always "normal"
  expect(body.notes).toBe("Se observó cojera o rigidez");
});

test("closing before saving asks to discard; keeping it leaves the sheet open", () => {
  const { getByLabelText, onClose } = renderSheet();
  fireEvent.press(getByLabelText("Cerrar"));
  expect(onClose).not.toHaveBeenCalled();
  const [title, , buttons] = Alert.alert.mock.calls[0];
  expect(title).toBe("¿Descartar este paseo?");
  expect(buttons.map((b) => b.text)).toEqual(["Conservarlo", "Descartar paseo"]);
  buttons[1].onPress();
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("a failed save shows a friendly error and can be tried again", async () => {
  global.fetch.mockReset();
  global.fetch
    .mockResolvedValueOnce({ ok: false, json: async () => ({ error: "boom" }) })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 2 }) });
  jest.spyOn(console, "error").mockImplementation(() => {});
  const { getByText } = renderSheet();
  fireEvent.press(getByText("Paseo normal"));
  await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith("Error", expect.stringMatching(/paseo/)));
  await waitFor(() => expect(getByText("Paseo normal")).toBeTruthy());
  fireEvent.press(getByText("Paseo normal"));
  await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
});
