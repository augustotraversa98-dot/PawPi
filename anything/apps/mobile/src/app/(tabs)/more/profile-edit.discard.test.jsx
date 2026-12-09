import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StyleSheet } from "react-native";

let mockCurrentPet;
let mockKeyboardVisible = false;
jest.mock("@/hooks/useKeyboardMetrics", () => () => ({
  keyboardVisible: mockKeyboardVisible,
  keyboardOverlap: mockKeyboardVisible ? 336 : 0,
}));

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
const mockListeners = {};
const mockNavigation = {
  addListener: jest.fn((evt, fn) => {
    mockListeners[evt] = fn;
    return () => delete mockListeners[evt];
  }),
  dispatch: jest.fn(),
};
const mockRouter = { back: jest.fn(), canGoBack: () => true, replace: jest.fn() };
jest.mock("expo-router", () => ({ useRouter: () => mockRouter, useNavigation: () => mockNavigation }));
jest.mock("expo-image", () => {
  const { View } = require("react-native");
  return { Image: (props) => require("react").createElement(View, props) };
});
jest.mock("expo-image-picker", () => ({
  MediaTypeOptions: { Images: "Images" },
  requestMediaLibraryPermissionsAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}));
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: mockCurrentPet, isLoading: false }),
}));

import ProfileEditScreen from "./profile-edit";

function makeClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

function renderScreen() {
  return render(
    <QueryClientProvider client={makeClient()}>
      <ProfileEditScreen />
    </QueryClientProvider>,
  );
}

function requestBody() {
  return JSON.parse(global.fetch.mock.calls[0][1].body);
}

const originalFetch = global.fetch;

beforeEach(() => {
  jest.spyOn(require("react-native").Alert, "alert").mockImplementation(() => {});
});

afterEach(() => {
  global.fetch = originalFetch;
  jest.restoreAllMocks();
});

const es = require("@/i18n/locales/es.json");
// Simulates Android Back / the header back removing the screen: returns whether it was blocked.
function leave() {
  const action = { type: "GO_BACK" };
  const e = { data: { action }, preventDefault: jest.fn() };
  mockListeners.beforeRemove(e);
  return e;
}

describe("Night run 2 (area I): leaving Edit profile with unsaved edits asks first", () => {
  beforeEach(() => {
    mockNavigation.dispatch.mockClear();
    mockCurrentPet = { id: 1, name: "Rex", birthday: "2020-01-01" };
  });

  it("nothing changed: leaves without a question", () => {
    renderScreen();
    const e = leave();
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(require("react-native").Alert.alert).not.toHaveBeenCalled();
  });

  it("a changed field: blocks, asks in Spanish, and Descartar completes the original navigation", () => {
    const api = renderScreen();
    fireEvent.changeText(api.getByDisplayValue("Rex"), "Rex II");
    const e = leave();
    expect(e.preventDefault).toHaveBeenCalled();
    const [title, , buttons] = require("react-native").Alert.alert.mock.calls[0];
    expect(title).toBe(es.common.discardTitle);
    expect(buttons.map((b) => b.text)).toEqual([es.common.keepEditing, es.common.discardConfirm]);
    buttons[1].onPress();
    expect(mockNavigation.dispatch).toHaveBeenCalledWith(e.data.action);
  });

  it("after a successful save it leaves freely, and the saved name is trimmed", async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ pet: { id: 1 } }) });
    const api = renderScreen();
    fireEvent.changeText(api.getByDisplayValue("Rex"), "  Rex II  ");
    fireEvent.press(api.getByText(es.profileEdit.saveChanges ?? "Guardar cambios"));
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalled());
    expect(JSON.parse(global.fetch.mock.calls[0][1].body).name).toBe("Rex II");
    const e = leave();
    expect(e.preventDefault).not.toHaveBeenCalled();
  });

  // R7-2-08: Back while the save is in flight is ignored (no prompt). Discarding then popped this screen, and the
  // save's own router.back() popped the screen underneath too.
  it("Back while saving is ignored: no prompt, no navigation", async () => {
    const { act } = require("@testing-library/react-native");
    mockRouter.back.mockClear();
    let finish;
    global.fetch = jest.fn(() => new Promise((r) => (finish = r)));
    const api = renderScreen();
    fireEvent.changeText(api.getByDisplayValue("Rex"), "Rex II");
    fireEvent.press(api.getByText(es.profileEdit.saveChanges ?? "Guardar cambios"));
    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    const e = leave();
    expect(e.preventDefault).toHaveBeenCalled();
    expect(require("react-native").Alert.alert).not.toHaveBeenCalled();
    expect(mockNavigation.dispatch).not.toHaveBeenCalled();
    await act(async () => finish({ ok: true, json: async () => ({ pet: { id: 1 } }) }));
    await waitFor(() => expect(mockRouter.back).toHaveBeenCalledTimes(1));
  });
});
