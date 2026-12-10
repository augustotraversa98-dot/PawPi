// Rx fulfillment request screen (ticket 2.71):
//   - empty state when no pharmacy providers exist;
//   - pickup request posts the right body (no address);
//   - delivery request posts the map address (2.68 LocationField);
//   - existing orders render with a Pay entry when a price is set.
// Map field, discovery, and fulfillment hooks are mocked.

import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";

let mockParams;
let mockProviders;
let mockOrders;
let mockRequest;
let mockRouter;

jest.mock("expo-router", () => ({
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockParams,
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k) => k }) }));
jest.mock("@/components/Map/LocationField", () => {
  const { Text, TouchableOpacity } = require("react-native");
  return ({ onChange, testID }) => (
    <TouchableOpacity
      testID={testID || "location-field"}
      onPress={() => onChange({ lat: 40.7, lng: -74, address: "123 Main St" })}
    >
      <Text>set address</Text>
    </TouchableOpacity>
  );
});
jest.mock("@/hooks/useProviders", () => ({
  useDiscoverProviders: () => mockProviders,
}));
jest.mock("@/hooks/useRxFulfillment", () => ({
  useRxFulfillmentOrders: () => mockOrders,
  useRequestFulfillment: () => mockRequest,
}));

import RxFulfillmentScreen from "./rx-fulfillment";

beforeEach(() => {
  mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn(), canGoBack: () => true };
  mockParams = { prescriptionId: "3", petId: "5", drugName: "Amoxicillin" };
  mockProviders = { data: [{ id: 100, name: "Pet Pharmacy" }], isLoading: false };
  mockOrders = { data: [] };
  mockRequest = { mutateAsync: jest.fn().mockResolvedValue({}), isPending: false };
});

it("shows an empty state when there are no pharmacy providers", () => {
  mockProviders = { data: [], isLoading: false };
  const { getByTestId } = render(<RxFulfillmentScreen />);
  expect(getByTestId("rxf-no-providers")).toBeTruthy();
});

it("pickup request posts the right body (no delivery address)", async () => {
  const { getByTestId } = render(<RxFulfillmentScreen />);
  fireEvent.press(getByTestId("rxf-provider-100"));
  fireEvent.press(getByTestId("rxf-method-pickup"));
  fireEvent.press(getByTestId("rxf-submit"));
  await waitFor(() =>
    expect(mockRequest.mutateAsync).toHaveBeenCalledWith({
      prescription_id: 3,
      provider_id: 100,
      method: "pickup",
      delivery_lat: null,
      delivery_lng: null,
      delivery_address: null,
    }),
  );
});

it("delivery request posts the map address", async () => {
  const { getByTestId } = render(<RxFulfillmentScreen />);
  fireEvent.press(getByTestId("rxf-provider-100"));
  // method defaults to delivery; set the address via the mocked LocationField
  fireEvent.press(getByTestId("rxf-location"));
  fireEvent.press(getByTestId("rxf-submit"));
  await waitFor(() =>
    expect(mockRequest.mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "delivery",
        delivery_address: "123 Main St",
        delivery_lat: 40.7,
        delivery_lng: -74,
      }),
    ),
  );
});

it("renders an existing order with a Pay entry when priced", () => {
  mockOrders = {
    data: [
      {
        id: 9,
        prescription_id: 3,
        provider_name: "Pet Pharmacy",
        method: "pickup",
        price_cents: 2500,
        status: "ready",
        order_status: null,
      },
    ],
  };
  const { getByTestId } = render(<RxFulfillmentScreen />);
  expect(getByTestId("rxf-order-9")).toBeTruthy();
  expect(getByTestId("rxf-pay-9")).toBeTruthy();
});

// Android pass D-09: a checkout URL that fails to open lands in the pay catch (alert), not an unhandled rejection.
it("alerts when the checkout URL can't be opened", async () => {
  const { Linking, Alert } = require("react-native");
  mockOrders = {
    data: [
      { id: 9, prescription_id: 3, provider_id: 100, provider_name: "Pet Pharmacy", method: "pickup", price_cents: 2500, status: "ready", order_status: null },
    ],
  };
  global.fetch = jest.fn((url) =>
    Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve(url === "/api/payments/checkout" ? { checkoutUrl: "https://pay", order: { id: 1 } } : {}),
    }),
  );
  const open = jest.spyOn(Linking, "openURL").mockRejectedValueOnce(new Error("no handler"));
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const { getByTestId } = render(<RxFulfillmentScreen />);
  fireEvent.press(getByTestId("rxf-pay-9"));
  await waitFor(() => expect(alert).toHaveBeenCalledWith("rxf.couldNotPay", expect.any(String)));
  expect(open).toHaveBeenCalledWith("https://pay");
  open.mockRestore();
  alert.mockRestore();
});

// Night run 2 (R2-E): opened with no history (deep link / notification), Back opens Health instead
// of dead-ending; with history it goes back.
it("Back falls back to Health when there is no history", () => {
  mockRouter.canGoBack = () => false;
  const { getByLabelText } = render(<RxFulfillmentScreen />);
  fireEvent.press(getByLabelText("common.back"));
  expect(mockRouter.replace).toHaveBeenCalledWith("/(tabs)/health");
  expect(mockRouter.back).not.toHaveBeenCalled();
});

it("Back goes back when there is history", () => {
  const { getByLabelText } = render(<RxFulfillmentScreen />);
  fireEvent.press(getByLabelText("common.back"));
  expect(mockRouter.back).toHaveBeenCalled();
});

// R4-4-18: a failed pharmacy read is an error with Retry, not "no pharmacies".
it("a failed pharmacy read shows Retry instead of the no-providers state", () => {
  const refetch = jest.fn();
  mockProviders = { data: undefined, isLoading: false, isError: true, refetch };
  const { getByTestId, queryByTestId } = render(<RxFulfillmentScreen />);
  expect(queryByTestId("rxf-no-providers")).toBeNull();
  fireEvent.press(getByTestId("rxf-providers-error-retry"));
  expect(refetch).toHaveBeenCalled();
});

// Round 2 (payments): a stale "Pay" on an order that was already paid → the server answers 409 already_paid. Say it is
// paid, don't link or open anything, refresh the list.
it("paying an order that was already paid says so and refreshes, without linking or opening a checkout", async () => {
  const { Linking, Alert } = require("react-native");
  const refetch = jest.fn();
  mockOrders = {
    data: [
      { id: 9, prescription_id: 3, provider_id: 100, provider_name: "Pet Pharmacy", method: "pickup", price_cents: 2500, status: "ready", order_status: null },
    ],
    refetch,
  };
  global.fetch = jest.fn(() =>
    Promise.resolve({
      ok: false,
      status: 409,
      json: () => Promise.resolve({ error: "This is already paid. Nothing was charged again.", code: "already_paid" }),
    }),
  );
  const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const { getByTestId } = render(<RxFulfillmentScreen />);
  fireEvent.press(getByTestId("rxf-pay-9"));
  await waitFor(() => expect(alert).toHaveBeenCalledWith("payments.alreadyPaidTitle", "payments.alreadyPaidBody"));
  expect(refetch).toHaveBeenCalledTimes(1);
  expect(global.fetch).toHaveBeenCalledTimes(1); // no PATCH linking an order
  expect(open).not.toHaveBeenCalled();
  open.mockRestore();
  alert.mockRestore();
});

// Sweep round 2 (dupes): `disabled` follows isPending, which turns true a render after the first tap, so a quick
// double tap sent the request twice. The handler now runs through useSingleFlight.
it("two quick taps on Request send ONE fulfillment request", () => {
  mockRequest.mutateAsync.mockImplementation(() => new Promise(() => {})); // still in flight
  const { getByTestId } = render(<RxFulfillmentScreen />);
  fireEvent.press(getByTestId("rxf-provider-100"));
  fireEvent.press(getByTestId("rxf-method-pickup"));
  fireEvent.press(getByTestId("rxf-submit"));
  fireEvent.press(getByTestId("rxf-submit"));
  expect(mockRequest.mutateAsync).toHaveBeenCalledTimes(1);
});
