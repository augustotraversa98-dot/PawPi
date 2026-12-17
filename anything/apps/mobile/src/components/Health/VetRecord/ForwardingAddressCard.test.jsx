// The per-pet forwarding address (0221) inside Medical history: it shows an address only when there really is one,
// copying it is one tap, and replacing it — which cannot be undone, since whoever has the old one loses it — asks.

import React from "react";
import { Alert } from "react-native";
import { render, fireEvent, waitFor } from "@testing-library/react-native";

const mockSetQueryData = jest.fn();

jest.mock("react-i18next", () => {
  const en = require("@/i18n/locales/en.json");
  const resolve = (key) => key.split(".").reduce((o, k) => (o == null ? o : o[k]), en);
  return {
    useTranslation: () => ({
      t: (key, opts) => {
        const value = resolve(key);
        if (typeof value !== "string") return key;
        return value.replace(/\{\{(\w+)\}\}/g, (_, name) => String(opts?.[name] ?? ""));
      },
    }),
  };
});
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));

let mockQueryResult = { data: { available: false } };
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ setQueryData: mockSetQueryData, invalidateQueries: jest.fn() }),
  useQuery: () => mockQueryResult,
}));
jest.mock("@/components/ui", () => {
  const { TouchableOpacity } = require("react-native");
  return { PressableScale: (props) => <TouchableOpacity {...props} /> };
});
const mockCopy = jest.fn(async () => {});
jest.mock("expo-clipboard", () => ({ setStringAsync: (...a) => mockCopy(...a) }));

import { ForwardingAddressCard } from "./ForwardingAddressCard";

const ADDRESS = "pawpi-abcdefghijklmnopqrstuvwxyz@inbox.pawpi.info";

beforeEach(() => {
  mockCopy.mockClear();
  mockSetQueryData.mockReset();
  jest.spyOn(Alert, "alert").mockImplementation(() => {}).mockClear();
  mockQueryResult = { data: { available: true, address: ADDRESS } };
  global.fetch = jest.fn(() =>
    Promise.resolve({ ok: true, json: () => Promise.resolve({ available: true, address: "pawpi-zzz@inbox.pawpi.info" }) }),
  );
});

test("while receiving is not set up there is no card, not an address that leads nowhere", () => {
  mockQueryResult = { data: { available: false } };
  const { queryByTestId } = render(<ForwardingAddressCard petId={3} petName="Buddy" />);
  expect(queryByTestId("forwarding-address")).toBeNull();
});

test("shows this dog's address, by name", () => {
  const { getByText, getByTestId } = render(<ForwardingAddressCard petId={3} petName="Buddy" />);
  expect(getByText("Email Buddy's records in")).toBeTruthy();
  expect(getByTestId("forwarding-address-value").props.children).toBe(ADDRESS);
});

test("copying it is one tap and says it worked", async () => {
  const { getByTestId, getByText } = render(<ForwardingAddressCard petId={3} petName="Buddy" />);
  fireEvent.press(getByTestId("forwarding-address-copy"));

  await waitFor(() => expect(mockCopy).toHaveBeenCalledWith(ADDRESS));
  await waitFor(() => expect(getByText("Copied")).toBeTruthy());
});

test("tapping the address itself copies it, not just the button", async () => {
  const { getByTestId, getByText } = render(<ForwardingAddressCard petId={3} petName="Buddy" />);
  fireEvent.press(getByTestId("forwarding-address-value"));

  await waitFor(() => expect(mockCopy).toHaveBeenCalledWith(ADDRESS));
  await waitFor(() => expect(getByText("Copied")).toBeTruthy());
});

test("a new address is asked about first, because the old one stops working at once", async () => {
  const { getByTestId } = render(<ForwardingAddressCard petId={3} petName="Buddy" />);
  fireEvent.press(getByTestId("forwarding-address-change"));

  expect(Alert.alert).toHaveBeenCalled();
  expect(global.fetch).not.toHaveBeenCalled();

  // Say yes on the alert.
  const confirm = Alert.alert.mock.calls.at(-1)[2].find((b) => b.style === "destructive");
  await confirm.onPress();

  expect(global.fetch).toHaveBeenCalledWith("/api/pets/3/inbox-address", { method: "POST" });
  expect(mockSetQueryData).toHaveBeenCalledWith(
    ["pet-inbox-address", 3],
    expect.objectContaining({ address: "pawpi-zzz@inbox.pawpi.info" }),
  );
});

test("a failed change says so instead of showing an address that was never issued", async () => {
  global.fetch = jest.fn(() => Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) }));
  const { getByTestId } = render(<ForwardingAddressCard petId={3} petName="Buddy" />);
  fireEvent.press(getByTestId("forwarding-address-change"));
  const confirm = Alert.alert.mock.calls.at(-1)[2].find((b) => b.style === "destructive");
  await confirm.onPress();

  await waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(2));
  expect(mockSetQueryData).not.toHaveBeenCalled();
});
