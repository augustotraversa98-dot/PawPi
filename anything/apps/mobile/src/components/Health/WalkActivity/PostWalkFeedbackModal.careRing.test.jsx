// A timed walk saved from the post-walk sheet fills the Care Ring's Walk segment right away (it used to wait for the
// next refetch, while a hand-logged walk refreshed it at once).

import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: ({ children }) => <View>{children}</View> };
});
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ data: { id: 7, name: "Mango" } }) }));

import PostWalkFeedbackModal from "./PostWalkFeedbackModal";

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  jest.runOnlyPendingTimers(); // the sheet's 1.5 s "saved" pause
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test("saving a timed walk refreshes the pet's Care Ring", async () => {
  jest.spyOn(global, "fetch").mockResolvedValue({ ok: true, json: async () => ({ id: 1 }) });
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  const invalidate = jest.spyOn(client, "invalidateQueries");
  const { getByText } = render(
    <QueryClientProvider client={client}>
      <PostWalkFeedbackModal
        visible
        onClose={jest.fn()}
        onComplete={jest.fn()}
        walkData={{ startTime: new Date("2030-03-01T10:00:00Z"), durationMinutes: 25, pace: "normal" }}
      />
    </QueryClientProvider>,
  );
  fireEvent.press(getByText("Paseo normal"));
  await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["care-ring", 7] }));
  const body = JSON.parse(global.fetch.mock.calls[0][1].body);
  expect(body).toMatchObject({ petId: 7, durationMinutes: 25 });
});
