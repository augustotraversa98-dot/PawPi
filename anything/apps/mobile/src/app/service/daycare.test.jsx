// Daycare & boarding booking (night run 2, R2-H): the stay form can't book backwards, shows the
// number of nights, books once on a double tap, asks before discarding a filled form, and the
// stay list shows dates in the APP language (EN + ES), never raw YYYY-MM-DD.

import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";

let mockLang = "en";
let mockStays;
let mockDateValues;
const mockBook = jest.fn();

jest.mock("react-i18next", () => ({
  useTranslation: (...a) =>
    require("@/i18n/testMock").makeReactI18nextMock(mockLang).useTranslation(...a),
}));
jest.mock("i18next", () => ({ __esModule: true, default: { get language() { return mockLang; } } }));
jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/RefreshableScrollView", () => {
  const { View } = require("react-native");
  return { RefreshableScrollView: ({ children }) => <View>{children}</View> };
});
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: ({ children }) => <View>{children}</View> };
});
// Each DateField emits the next value queued for its placeholder ("Select start" / "Select end").
jest.mock("@/components/DateField", () => {
  const { Pressable, Text } = require("react-native");
  return {
    __esModule: true,
    default: ({ onChange, placeholder }) => (
      <Pressable testID={`date-${placeholder}`} onPress={() => onChange(mockDateValues[placeholder].shift())}>
        <Text>{placeholder}</Text>
      </Pressable>
    ),
  };
});
jest.mock("@/components/Providers/RatingBadge", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: () => <View /> };
});
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: { id: 5, name: "Rex" } }),
}));
jest.mock("@/hooks/useProviders", () => ({
  useDiscoverProviders: () => ({
    data: [{ id: 1, slug: "happy-stays", name: "Happy Stays" }],
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  }),
  useDaycareStays: () => ({ data: mockStays }),
  useBookDaycareStay: () => ({ mutateAsync: mockBook, isPending: false }),
}));

import DaycareScreen from "./daycare";

const START = "Select start";
const END = "Select end";

beforeEach(() => {
  mockLang = "en";
  mockStays = [];
  mockBook.mockReset().mockResolvedValue({ checkoutUrl: null });
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

function openForm(dates) {
  mockDateValues = dates;
  const view = render(<DaycareScreen />);
  fireEvent.press(view.getByTestId("daycare-book-1"));
  return view;
}

test("placeholders used by the stub are the real EN copy", () => {
  const en = require("@/i18n/locales/en.json");
  expect(en.daycare.selectStart).toBe(START);
  expect(en.daycare.selectEnd).toBe(END);
});

test("shows the number of nights once both dates are picked", () => {
  const view = openForm({ [START]: ["2099-07-01"], [END]: ["2099-07-04"] });
  fireEvent.press(view.getByTestId(`date-${START}`));
  fireEvent.press(view.getByTestId(`date-${END}`));
  expect(view.getByTestId("daycare-stay-nights").props.children).toBe("3 nights");
});

test("moving the start past the end clears the end (a stay can't run backwards)", async () => {
  const view = openForm({ [START]: ["2099-07-01", "2099-07-10"], [END]: ["2099-07-04"] });
  fireEvent.press(view.getByTestId(`date-${START}`));
  fireEvent.press(view.getByTestId(`date-${END}`));
  fireEvent.press(view.getByTestId(`date-${START}`)); // now 10 Jul > 4 Jul
  expect(view.queryByTestId("daycare-stay-nights")).toBeNull();
  fireEvent.press(view.getByTestId("daycare-confirm-stay"));
  expect(Alert.alert).toHaveBeenCalledWith("Pick dates", expect.any(String));
  expect(mockBook).not.toHaveBeenCalled();
});

test("an end date before the start is blocked with a clear message (no POST)", () => {
  // End picked first, then a later start: changeStart clears it; picking an earlier end again
  // is still refused at submit.
  const view = openForm({ [START]: ["2099-07-10"], [END]: ["2099-07-04", "2099-07-04"] });
  fireEvent.press(view.getByTestId(`date-${START}`));
  fireEvent.press(view.getByTestId(`date-${END}`));
  fireEvent.press(view.getByTestId("daycare-confirm-stay"));
  expect(Alert.alert).toHaveBeenCalledWith("Check the dates", "The end date can't be before the start date.");
  expect(mockBook).not.toHaveBeenCalled();
});

test("a double tap books the stay once, with trimmed instructions", async () => {
  let resolveBook;
  mockBook.mockImplementation(() => new Promise((r) => { resolveBook = r; }));
  const view = openForm({ [START]: ["2099-07-01"], [END]: ["2099-07-03"] });
  fireEvent.press(view.getByTestId(`date-${START}`));
  fireEvent.press(view.getByTestId(`date-${END}`));
  fireEvent.changeText(view.getByPlaceholderText(/Two cups/), "   ");
  fireEvent.press(view.getByTestId("daycare-confirm-stay"));
  fireEvent.press(view.getByTestId("daycare-confirm-stay"));
  expect(mockBook).toHaveBeenCalledTimes(1);
  expect(mockBook.mock.calls[0][0]).toMatchObject({
    provider_id: 1,
    start_date: "2099-07-01",
    end_date: "2099-07-03",
    feeding_instructions: null,
  });
  resolveBook({ checkoutUrl: null });
  await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith("Stay booked", expect.any(String)));
});

test("closing a filled stay form asks first", () => {
  const view = openForm({ [START]: ["2099-07-01"], [END]: [] });
  fireEvent.press(view.getByTestId(`date-${START}`));
  fireEvent.press(view.getByLabelText("Close"));
  expect(Alert.alert).toHaveBeenCalledWith(
    "Discard this booking?",
    "What you entered won't be sent.",
    expect.any(Array),
  );
});

test("stay dates render in the app language, not raw ISO (EN + ES)", () => {
  mockStays = [
    { id: 3, status: "booked", provider_name: "Happy Stays", start_date: "2099-07-01", end_date: "2099-07-04" },
  ];
  const en = render(<DaycareScreen />);
  expect(en.getByText(/1 July 2099 → 4 July 2099/)).toBeTruthy();
  en.unmount();
  mockLang = "es";
  const es = render(<DaycareScreen />);
  expect(es.getByText(/1 de julio de 2099 → 4 de julio de 2099/)).toBeTruthy();
  expect(es.queryByText(/2099-07-01/)).toBeNull();
});
