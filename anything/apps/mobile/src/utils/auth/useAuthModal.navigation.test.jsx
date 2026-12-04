import React from "react";
import { Platform } from "react-native";
import { render, act } from "@testing-library/react-native";

// F-09 (P0, Android): after an email/password sign-in the app must leave the auth screens exactly once.
// React Native's Modal differs by platform once `visible` turns false: Android drops its children at once,
// iOS keeps them until the dismiss animation ends. The mock below reproduces both, so navigation that lives
// inside the modal's children (AuthWebView) would never run on Android and would run twice on iOS.
jest.mock("react-native/Libraries/Modal/Modal", () => {
  const { Platform: P } = jest.requireActual("react-native");
  const ReactActual = jest.requireActual("react");
  function MockModal({ visible, children }) {
    const wasShown = ReactActual.useRef(false);
    if (visible) wasShown.current = true;
    if (visible) return children;
    // iOS: a modal that was showing keeps its children while it animates out.
    return P.OS === "ios" && wasShown.current ? children : null;
  }
  return { __esModule: true, default: MockModal };
});
jest.mock("react-native-webview", () => ({ WebView: () => null }));
jest.mock("expo-router", () => ({ router: { replace: jest.fn() } }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key) => key, i18n: { language: "es" } }) }));
jest.mock("@/telemetry/track", () => ({ trackFunnel: jest.fn() }));
jest.mock("@/telemetry/useFormTelemetry", () => ({ useFormTelemetry: () => ({ complete: jest.fn() }) }));
jest.mock("@/utils/appAlert", () => ({ translate: (_key, fallback) => fallback }));
jest.mock("./AuthSocialPanel", () => ({ AuthSocialPanel: () => null }));
jest.mock("./store", () => {
  const { create } = jest.requireActual("zustand");
  const useAuthStore = create((set) => ({ auth: null, isReady: true, setAuth: (auth) => set({ auth }) }));
  const useAuthModal = create((set) => ({
    isOpen: false,
    mode: "signin",
    open: ({ mode }) => set({ isOpen: true, mode }),
    close: () => set({ isOpen: false }),
  }));
  return { useAuthStore, useAuthModal };
});

const { router } = require("expo-router");
const { useAuthStore, useAuthModal } = require("./store");

const originalOS = Platform.OS;
let AuthModal;
beforeAll(() => {
  process.env.EXPO_PUBLIC_BASE_URL = "https://app.test";
  process.env.EXPO_PUBLIC_PROXY_BASE_URL = "https://app.test";
  ({ AuthModal } = require("./useAuthModal"));
});

beforeEach(() => {
  router.replace.mockClear();
  useAuthStore.setState({ auth: null, isReady: true });
  useAuthModal.setState({ isOpen: false, mode: "signin" });
});
afterEach(() => {
  Platform.OS = originalOS;
});

const signInThroughModal = () => {
  render(<AuthModal />);
  act(() => useAuthModal.getState().open({ mode: "signin" }));
  // The WebView's token fetch stores the session.
  act(() => useAuthStore.getState().setAuth({ jwt: "session", user: { id: "1" } }));
};

describe("AuthModal: leaves the auth screens after an email/password sign-in", () => {
  it("navigates on Android, where the modal unmounts its children at once", () => {
    Platform.OS = "android";
    signInThroughModal();
    expect(useAuthModal.getState().isOpen).toBe(false);
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith("/auth/expo-web-success");
  });

  it("navigates once on iOS, where the modal's children outlive the close", () => {
    Platform.OS = "ios";
    signInThroughModal();
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith("/auth/expo-web-success");
  });

  it("does not navigate when a session exists but no sign-in window was open", () => {
    Platform.OS = "android";
    useAuthStore.setState({ auth: { jwt: "session", user: { id: "1" } } });
    render(<AuthModal />);
    expect(router.replace).not.toHaveBeenCalled();
  });
});
