// The Quick add entry exists only when GET /api/smart-entry/status says enabled AND the person may add records for the pet.

import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock("lucide-react-native", () => new Proxy({}, { get: (_, key) => (key === "then" ? undefined : () => null) }));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("en"));
jest.mock("@/utils/auth/store", () => ({ useAuthStore: (select) => select({ auth: { user: { id: 3 } } }) }));
jest.mock("@/components/ui", () => {
  const { TouchableOpacity } = require("react-native");
  return { PressableScale: (props) => <TouchableOpacity {...props} /> };
});

import SmartEntryButton from "./SmartEntryButton";

const owner = { id: 1, name: "Mango", access_role: "owner" };
const answer = (status, body) => jest.fn(async () => ({ ok: status < 400, status, json: async () => body }));
let client;
const show = (pet) => {
  client = new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <SmartEntryButton pet={pet} />
    </QueryClientProvider>,
  );
};
const settled = () => waitFor(() => expect(client.isFetching()).toBe(0));

beforeEach(() => jest.clearAllMocks());
afterEach(() => client?.clear());

it("enabled → the entry opens Quick add", async () => {
  global.fetch = answer(200, { enabled: true });
  const screen = show(owner);
  const button = await waitFor(() => screen.getByTestId("quick-add-entry"));
  fireEvent.press(button);
  expect(mockPush).toHaveBeenCalledWith("/quick-add");
  expect(global.fetch).toHaveBeenCalledWith("/api/smart-entry/status");
});

it.each([
  ["off (404)", 404, { disabled: true }],
  ["not enabled", 200, { enabled: false }],
  ["a server error", 500, {}],
  ["signed out", 401, {}],
])("%s → nothing renders", async (_label, status, body) => {
  global.fetch = answer(status, body);
  const screen = show(owner);
  await settled();
  expect(screen.toJSON()).toBeNull();
});

it.each([
  ["a caregiver", { id: 7, name: "Luna", is_shared: true, access_role: "caregiver" }],
  ["no pet yet", null],
])("%s: nothing renders and the server is not even asked", async (_label, pet) => {
  global.fetch = answer(200, { enabled: true });
  const screen = show(pet);
  await settled();
  expect(screen.toJSON()).toBeNull();
  expect(global.fetch).not.toHaveBeenCalled();
});
