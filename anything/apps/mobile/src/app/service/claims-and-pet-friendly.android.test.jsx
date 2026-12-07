// Android pass G: My claims + Pet-friendly used theme tokens that don't exist (COLORS.brown,
// TYPE.h3/h4 → unstyled black headings, placeholder colour "undefined80") and showed the EMPTY
// state on a fetch error with no way to retry. Render loading / empty / error / long-text / Spanish.
import React from "react";
import { StyleSheet } from "react-native";
import { render, fireEvent } from "@testing-library/react-native";
import { COLORS } from "@/constants/colors";

let mockLang = "en";
let mockClaims;
let mockProviders;

jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));
jest.mock("react-i18next", () => {
  const en = require("@/i18n/testMock").makeReactI18nextMock("en");
  const es = require("@/i18n/testMock").makeReactI18nextMock("es");
  return { ...en, useTranslation: () => (mockLang === "es" ? es : en).useTranslation() };
});
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/hooks/useProviderClaims", () => ({ useMyClaims: () => mockClaims }));
jest.mock("@/hooks/useProviders", () => ({ useDiscoverProviders: () => mockProviders }));

import MyClaimsScreen from "./my-claims";
import PetFriendlyScreen from "./pet-friendly";

const q = (data, extra = {}) => ({
  data,
  isLoading: false,
  isError: false,
  isRefetching: false,
  refetch: jest.fn(),
  ...extra,
});

const LONG = "Peluquería y Veterinaria Canina del Barrio de San Telmo ".repeat(4);

beforeEach(() => {
  mockLang = "en";
  mockClaims = q([]);
  mockProviders = q([]);
});

describe.each([
  ["MyClaims", MyClaimsScreen, (v) => (mockClaims = v), "claim.myClaimsTitle"],
  ["PetFriendly", PetFriendlyScreen, (v) => (mockProviders = v), "petFriendly.title"],
])("%s", (_name, Screen, setData, titleKey) => {
  test("loading renders without throwing", () => {
    setData({ ...q(undefined), isLoading: true });
    expect(() => render(<Screen />)).not.toThrow();
  });

  test("fetch error shows a retry instead of the empty state", () => {
    const refetch = jest.fn();
    setData(q(undefined, { isError: true, refetch }));
    const { getByTestId, getByText } = render(<Screen />);
    expect(getByText("Something went wrong. Please try again.")).toBeTruthy();
    fireEvent.press(getByTestId("error-state-retry"));
    expect(refetch).toHaveBeenCalled();
  });

  test("error with cached rows keeps showing the rows", () => {
    setData(q([{ id: 1, provider_name: "Cached", name: "Cached", status: "pending" }], { isError: true }));
    const { getByText, queryByTestId } = render(<Screen />);
    expect(getByText("Cached")).toBeTruthy();
    expect(queryByTestId("error-state")).toBeNull();
  });

  test("Spanish + long names render; headings use real brand tokens", () => {
    mockLang = "es";
    setData(q([{ id: 2, provider_name: LONG, name: LONG, status: "approved", location_address: LONG }]));
    const { getAllByText, getByText } = render(<Screen />);
    const row = getAllByText(LONG)[0];
    expect(StyleSheet.flatten(row.props.style).color).toBe(COLORS.warmBrown);
    expect(StyleSheet.flatten(row.props.style).fontSize).toBeGreaterThan(0);
    const es = require("@/i18n/locales/es.json");
    const title = getByText(titleKey.split(".").reduce((o, k) => o[k], es));
    expect(StyleSheet.flatten(title.props.style).fontSize).toBeGreaterThan(0);
  });
});
