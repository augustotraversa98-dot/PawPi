// G-10 (night run 2): on Android the claim modal (a pageSheet = full-screen edge-to-edge window)
// keeps its title + close button below the status bar.
import React from "react";
import { Platform, StyleSheet } from "react-native";
import { render, fireEvent } from "@testing-library/react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("@/utils/auth/useAuth", () => ({
  useAuth: () => ({ isAuthenticated: true, signIn: jest.fn() }),
}));
jest.mock("@/hooks/useProviderClaims", () => ({
  useMyClaimForProvider: () => ({ data: null }),
  useOpenClaim: () => ({ mutate: jest.fn(), isPending: false }),
}));
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: ({ children }) => <View>{children}</View> };
});

import ClaimCTA from "./ClaimCTA";

afterEach(() => {
  Platform.OS = "ios";
});

function openModal() {
  const view = render(
    <SafeAreaInsetsContext.Provider value={{ top: 32, bottom: 40, left: 0, right: 0 }}>
      <ClaimCTA providerId={9} claimStatus="unclaimed" />
    </SafeAreaInsetsContext.Provider>,
  );
  fireEvent.press(view.getByTestId("provider-claim-cta"));
  return view;
}

test("Android: the header clears the status bar (Spanish copy)", () => {
  Platform.OS = "android";
  const view = openModal();
  const style = StyleSheet.flatten(view.getByTestId("claim-modal-header").props.style);
  expect(style.paddingTop).toBeGreaterThanOrEqual(32);
  const es = require("@/i18n/locales/es.json");
  expect(view.getByText(es.claim.modalTitle)).toBeTruthy();
});

test("iOS: the sheet header keeps its normal padding", () => {
  Platform.OS = "ios";
  const view = openModal();
  const style = StyleSheet.flatten(view.getByTestId("claim-modal-header").props.style);
  expect(style.paddingTop).toBeLessThan(32);
});
