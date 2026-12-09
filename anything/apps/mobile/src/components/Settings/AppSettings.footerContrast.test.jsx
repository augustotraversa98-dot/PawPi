// QA night 2026-12-05 (Android): the Settings footer "Made with 🐾 for pet parents" was peach on cream — close to
// invisible. It now uses the muted brown body tone; this checks the WCAG contrast against the screen background.
import React from "react";
import { render } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { COLORS } from "@/constants/colors";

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

function luminance(hex) {
  const n = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255);
  const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

it("the 'Made with' footer is readable on the cream background (WCAG AA for small text)", () => {
  const { getByTestId } = render(<AppSettings />);
  const footer = getByTestId("settings-made-with");
  expect(footer.props.children).toBe("Made with 🐾 for pet parents");
  const color = StyleSheet.flatten(footer.props.style).color;
  expect(contrast(color, COLORS.cream)).toBeGreaterThanOrEqual(4.5);
});
