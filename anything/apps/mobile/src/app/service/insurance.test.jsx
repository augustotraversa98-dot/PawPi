// Insurance marketplace screen (ticket 2.54): discovery filtered to `insurance`; lists published
// plans; compare view; quote form prefilled from the pet posts a lead with owner-entered fields.

import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";

let mockInsurers;
let mockPlans;
const mockDiscover = jest.fn(() => ({ data: mockInsurers, isLoading: false, isError: false, refetch: jest.fn() }));
const mockSubmit = jest.fn(() => Promise.resolve({ lead: { id: 1 } }));

jest.mock("react-i18next", () => ({
  useTranslation: () => require("@/i18n/testMock").makeReactI18nextMock(global.__lang || "en").useTranslation(),
}));
jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn() }) }));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/RefreshableScrollView", () => {
  const { View } = require("react-native");
  return { RefreshableScrollView: ({ children }) => <View>{children}</View> };
});
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: { id: 5, name: "Rex", species: "dog", breed: "Beagle", age_years: 3 } }),
}));
jest.mock("@/hooks/useProviders", () => ({ useDiscoverProviders: (...a) => mockDiscover(...a) }));
jest.mock("@/hooks/useInsurance", () => ({
  useInsurancePlans: () => ({ data: mockPlans, ...mockPlansExtra }),
  useSubmitInsuranceLead: () => ({ mutateAsync: mockSubmit, isPending: false }),
}));

import InsuranceScreen from "./insurance";

let mockPlansExtra = {};

beforeEach(() => {
  jest.clearAllMocks();
  mockInsurers = [{ id: 10, name: "PawSure" }];
  mockPlans = [
    { id: 1, name: "Gold", tier: "Premium", monthly_price_min: 20, monthly_price_max: 40, deductible: "$100", reimbursement: "80%", coverage_highlights: ["Accidents", "Illness"] },
    { id: 2, name: "Silver", monthly_price_min: 10, monthly_price_max: 20, coverage_highlights: [] },
  ];
});

test("discovery is filtered to the insurance capability", () => {
  render(<InsuranceScreen />);
  expect(mockDiscover).toHaveBeenCalledWith("insurance");
});

test("selecting an insurer lists its published plans with price range + highlights", () => {
  const { getByTestId, getByText } = render(<InsuranceScreen />);
  fireEvent.press(getByTestId("insurer-10"));
  expect(getByTestId("plan-1")).toBeTruthy();
  expect(getByText(/Gold/)).toBeTruthy();
  expect(getByText("$20–$40/mo")).toBeTruthy();
  expect(getByText("• Accidents")).toBeTruthy();
});

test("monthly prices are written the Argentine way, from the stored numbers", () => {
  mockPlans = [
    { id: 1, name: "Gold", monthly_price_min: "1000000.43", monthly_price_max: "25000000", coverage_highlights: [] },
    { id: 2, name: "Silver", monthly_price_min: null, monthly_price_max: "1500.50", coverage_highlights: [] },
  ];
  const { getByTestId, getByText } = render(<InsuranceScreen />);
  fireEvent.press(getByTestId("insurer-10"));
  expect(getByText("$1.000.000,43–$25.000.000/mo")).toBeTruthy();
  expect(getByText("$1.500,50/mo")).toBeTruthy();
});

test("comparing two plans renders the compare view", () => {
  const { getByTestId, queryByTestId } = render(<InsuranceScreen />);
  fireEvent.press(getByTestId("insurer-10"));
  expect(queryByTestId("compare-view")).toBeNull();
  fireEvent.press(getByTestId("compare-1"));
  fireEvent.press(getByTestId("compare-2"));
  expect(getByTestId("compare-view")).toBeTruthy();
});

test("the quote form prefills from the pet and posts a lead", async () => {
  const { getByTestId } = render(<InsuranceScreen />);
  fireEvent.press(getByTestId("insurer-10"));
  fireEvent.press(getByTestId("quote-1"));
  fireEvent.changeText(getByTestId("quote-email"), "me@example.com");
  fireEvent.press(getByTestId("submit-quote"));
  await waitFor(() =>
    expect(mockSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        provider_id: 10,
        plan_id: 1,
        pet_id: 5,
        pet_species: "dog",
        pet_breed: "Beagle",
        pet_age: "~3",
        contact_email: "me@example.com",
      }),
    ),
  );
});

describe("quote contact (R5-1)", () => {
  const en = require("@/i18n/locales/en.json");
  const es = require("@/i18n/locales/es.json");
  let alertSpy;
  beforeEach(() => {
    alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  });
  afterEach(() => {
    alertSpy.mockRestore();
    delete global.__lang;
  });
  const openQuote = () => {
    const screen = render(<InsuranceScreen />);
    fireEvent.press(screen.getByTestId("insurer-10"));
    fireEvent.press(screen.getByTestId("quote-1"));
    return screen;
  };

  test.each([["en", en], ["es", es]])("%s: a request with no email and no phone is not sent", async (lang, catalog) => {
    global.__lang = lang;
    const { getByTestId } = openQuote();
    fireEvent.changeText(getByTestId("quote-email"), "   ");
    fireEvent.press(getByTestId("submit-quote"));
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith(catalog.common.error, catalog.insurance.contactNeeded));
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  test.each([["en", en], ["es", es]])("%s: a mistyped email is refused", async (lang, catalog) => {
    global.__lang = lang;
    const { getByTestId } = openQuote();
    fireEvent.changeText(getByTestId("quote-email"), "juan@gmail");
    fireEvent.press(getByTestId("submit-quote"));
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith(catalog.common.error, catalog.common.invalidEmail));
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  test("a pasted email with a trailing space is sent trimmed; a phone alone is enough", async () => {
    const { getByTestId } = openQuote();
    expect(getByTestId("quote-phone").props.keyboardType).toBe("phone-pad");
    fireEvent.changeText(getByTestId("quote-email"), " me@example.com ");
    fireEvent.press(getByTestId("submit-quote"));
    await waitFor(() =>
      expect(mockSubmit).toHaveBeenCalledWith(expect.objectContaining({ contact_email: "me@example.com" })),
    );
    mockSubmit.mockClear();
    const second = openQuote();
    fireEvent.changeText(second.getByTestId("quote-phone"), "+54 9 11 5555-0000");
    fireEvent.press(second.getByTestId("submit-quote"));
    await waitFor(() =>
      expect(mockSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ contact_email: null, contact_phone: "+54 9 11 5555-0000" }),
      ),
    );
  });
});

test("empty insurers + empty plans show empty states (no fakes)", () => {
  mockInsurers = [];
  const { getByTestId } = render(<InsuranceScreen />);
  expect(getByTestId("insurers-empty")).toBeTruthy();
});

// R4-4-19: a failed plans read is an error with Retry, not "no plans yet".
test("a failed plans read shows Retry instead of 'no plans yet'", () => {
  const refetch = jest.fn();
  mockPlans = undefined;
  mockPlansExtra = { isError: true, refetch };
  const { getByTestId, queryByTestId, getByText } = render(<InsuranceScreen />);
  fireEvent.press(getByText("PawSure"));
  expect(queryByTestId("plans-empty")).toBeNull();
  fireEvent.press(getByTestId("plans-error-retry"));
  expect(refetch).toHaveBeenCalled();
  mockPlansExtra = {};
});

// Sweep round 2 (dupes): `disabled` follows isPending, which turns true a render after the first tap, so a quick
// double tap sent the request twice. The handler now runs through useSingleFlight.
test("two quick taps on Request quote send ONE lead to the insurer", () => {
  mockSubmit.mockImplementation(() => new Promise(() => {})); // still in flight
  const { getByTestId } = render(<InsuranceScreen />);
  fireEvent.press(getByTestId("insurer-10"));
  fireEvent.press(getByTestId("quote-1"));
  fireEvent.changeText(getByTestId("quote-email"), "me@example.com");
  fireEvent.press(getByTestId("submit-quote"));
  fireEvent.press(getByTestId("submit-quote"));
  expect(mockSubmit).toHaveBeenCalledTimes(1);
});
