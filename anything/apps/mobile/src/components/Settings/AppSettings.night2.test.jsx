// Night run 2 (area I): a legal link that cannot open is reported under ITS name (not always "Privacy Policy");
// the language choice and the switches tell a screen reader what they are; Delete account is a button.
import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { Alert, Linking } from "react-native";

jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), replace: jest.fn() }) }));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("@/utils/auth/useAuth", () => ({ useAuth: () => ({ setAuth: jest.fn() }) }));
jest.mock("@/i18n/localePreference", () => ({
  getLocalePreference: jest.fn().mockResolvedValue("en"),
  setLocalePreference: jest.fn(),
}));
jest.mock("@/components/Health/WalkActivity/WalkTrackingSettings", () => () => null);

const mockLegal = { privacy: "", terms: "", eula: "" };
jest.mock("@/constants/legal", () => ({
  SUPPORT_EMAIL: "support@pawpi.info",
  HELP_CENTER_URL: "",
  get PRIVACY_POLICY_URL() {
    return mockLegal.privacy;
  },
  get TERMS_OF_SERVICE_URL() {
    return mockLegal.terms;
  },
  get EULA_URL() {
    return mockLegal.eula;
  },
}));

import AppSettings from "./AppSettings";

let openURL;
beforeEach(() => {
  mockLegal.privacy = "https://www.pawpi.info/privacy";
  mockLegal.terms = "https://www.pawpi.info/terms";
  mockLegal.eula = "https://www.pawpi.info/eula";
  openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
});

it("a Terms link that fails to open says 'Terms of Service' (and EULA says EULA)", async () => {
  const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  openURL.mockRejectedValue(new Error("no browser"));
  const { getByText } = render(<AppSettings />);
  fireEvent.press(getByText("Terms of Service"));
  await waitFor(() => expect(alertSpy).toHaveBeenCalled());
  expect(alertSpy.mock.calls[0][0]).toBe("Terms of Service");
  fireEvent.press(getByText("End User License Agreement (EULA)"));
  await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(2));
  expect(alertSpy.mock.calls[1][0]).toBe("End User License Agreement (EULA)");
});

it("language options are radios with the chosen one selected", async () => {
  const { getByTestId } = render(<AppSettings />);
  await waitFor(() => expect(getByTestId("lang-en").props.accessibilityState).toEqual({ selected: true }));
  expect(getByTestId("lang-en").props.accessibilityRole).toBe("radio");
  expect(getByTestId("lang-es").props.accessibilityState).toEqual({ selected: false });
});

it("Delete account is announced as a button", () => {
  const { getByTestId } = render(<AppSettings />);
  expect(getByTestId("delete-account").props.accessibilityRole).toBe("button");
});
