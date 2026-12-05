// Shop screen orders + auto-reorder (night run 2, R2-H): statuses and plan cadences show as
// words in the app language (never the raw database value), and a failed auto-reorder cancel
// tells the owner instead of silently leaving the plan active.
import React from "react";
import { render, fireEvent } from "@testing-library/react-native";
import { Alert } from "react-native";

let mockLang = "en";
let mockOrders;
let mockSubs;
const mockUpdate = jest.fn();

jest.mock("react-i18next", () => ({
  useTranslation: (...a) =>
    require("@/i18n/testMock").makeReactI18nextMock(mockLang).useTranslation(...a),
}));
jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/RefreshableScrollView", () => {
  const { View } = require("react-native");
  return { RefreshableScrollView: ({ children }) => <View>{children}</View> };
});
jest.mock("@/hooks/useRefresh", () => ({ useRefresh: () => ({ refreshing: false, onRefresh: jest.fn() }) }));
jest.mock("@/components/Providers/StorefrontCatalog", () => () => null);
jest.mock("@/components/Providers/RatingBadge", () => () => null);
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ data: { id: 5 } }) }));
jest.mock("@/hooks/useProviders", () => ({
  useDiscoverProviders: () => ({ data: [], isLoading: false, isError: false, refetch: jest.fn() }),
  useShopOrders: () => ({ data: mockOrders, isLoading: false, isError: false, refetch: jest.fn() }),
  useShopSubscriptions: () => ({ data: mockSubs, isLoading: false, isError: false, refetch: jest.fn() }),
  useCreateShopSubscription: () => ({ mutate: jest.fn(), isPending: false }),
  useUpdateShopSubscription: () => ({ mutate: mockUpdate, isPending: false }),
}));

import ShopScreen from "./shop";

const catalog = (lang) => require(`@/i18n/locales/${lang}.json`).shop;

beforeEach(() => {
  mockLang = "en";
  mockOrders = [];
  mockSubs = [];
  mockUpdate.mockReset();
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

test.each(["en", "es"])("orders show the payment status in words (%s)", (lang) => {
  mockLang = lang;
  mockOrders = [
    { id: 1, provider_name: "Paws", status: "paid", fulfillment_status: "shipped", amount_cents: 1000, currency: "ARS", items: [] },
  ];
  const view = render(<ShopScreen />);
  fireEvent.press(view.getByText(catalog(lang).tabOrders));
  const paid = catalog(lang).status.paid;
  expect(view.getByText(catalog(lang).paymentLabel.replace("{{status}}", paid))).toBeTruthy();
  expect(view.queryByText(/: paid$/)).toBeNull();
});

test("an unknown order status is not shown raw", () => {
  mockOrders = [
    { id: 1, provider_name: "Paws", status: "weird_db_state", amount_cents: 1000, currency: "ARS", items: [] },
  ];
  const view = render(<ShopScreen />);
  fireEvent.press(view.getByText(catalog("en").tabOrders));
  expect(view.queryByText(/weird_db_state/)).toBeNull();
});

test.each(["en", "es"])("auto-reorder plans show a translated cadence (%s)", (lang) => {
  mockLang = lang;
  mockSubs = [
    { id: 4, product_name: "Kibble", status: "active", plan: "monthly", quantity: 2, provider_name: "Paws" },
  ];
  const view = render(<ShopScreen />);
  fireEvent.press(view.getByText(catalog(lang).tabAutoReorder));
  expect(view.getByText(`${catalog(lang).plan.monthly} · × 2 · Paws`)).toBeTruthy();
});

test("a failed auto-reorder cancel shows an error", () => {
  mockSubs = [{ id: 4, product_name: "Kibble", status: "active", plan: "weekly", quantity: 1 }];
  mockUpdate.mockImplementation((vars, opts) => opts.onError(new Error("network")));
  Alert.alert.mockImplementation((title, msg, buttons) =>
    buttons?.find((b) => b.style === "destructive")?.onPress(),
  );
  const view = render(<ShopScreen />);
  fireEvent.press(view.getByText(catalog("en").tabAutoReorder));
  fireEvent.press(view.getByText(catalog("en").cancelAutoReorder));
  expect(mockUpdate).toHaveBeenCalledWith({ id: 4, status: "cancelled" }, expect.any(Object));
  expect(Alert.alert).toHaveBeenCalledWith(catalog("en").cancelFailed, expect.any(String));
});
