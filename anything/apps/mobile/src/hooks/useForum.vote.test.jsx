// Night run 2 R2-G-01 (round-1 F-10): a failed forum vote says so instead of doing nothing.
import React from "react";
import { renderHook, act, waitFor } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mockAlertError = jest.fn();
jest.mock("@/utils/appAlert", () => ({ alertError: (...a) => mockAlertError(...a) }));

import { useForumVote } from "./useForum";

const wrapper = ({ children }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}>
    {children}
  </QueryClientProvider>
);

afterEach(() => mockAlertError.mockReset());

test("a refused vote shows the localized 'couldn't vote' alert", async () => {
  global.fetch = jest.fn(async () => ({ ok: false, status: 400, json: async () => ({ error: "Invalid target" }) }));
  const { result } = renderHook(() => useForumVote(), { wrapper });
  act(() => result.current.mutate({ targetType: "thread", targetId: 5, value: 1 }));
  await waitFor(() => expect(mockAlertError).toHaveBeenCalledTimes(1));
  expect(mockAlertError.mock.calls[0][1]).toBe("appAlerts.couldNotVote");
});

test("an offline vote (fetch throws) also says so", async () => {
  global.fetch = jest.fn(async () => {
    throw new TypeError("Network request failed");
  });
  const { result } = renderHook(() => useForumVote(), { wrapper });
  act(() => result.current.mutate({ targetType: "comment", targetId: 9, value: -1 }));
  await waitFor(() => expect(mockAlertError).toHaveBeenCalledTimes(1));
});

test("a successful vote shows no alert", async () => {
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ score: 3, myVote: 1 }) }));
  const { result } = renderHook(() => useForumVote(), { wrapper });
  await act(async () => {
    await result.current.mutateAsync({ targetType: "thread", targetId: 5, value: 1 });
  });
  expect(mockAlertError).not.toHaveBeenCalled();
});
