// The bell answers a tap before the server does (Tats, 2026-12-12): "Mark all as read" used to wait for the
// request + a refetch and looked broken; swipe-to-delete removes the row at once. A failed request puts the
// cache back exactly as it was. fetch is mocked; no network.

import React from "react";
import { renderHook, waitFor, act } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

jest.mock("@/hooks/useFocusedPolling", () => ({ useFocusedQuery: jest.fn() }));

import { useMarkNotificationsRead, useDeleteNotifications } from "./useNotifications";

function makeClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } },
  });
}
const wrap = (client) =>
  function Wrapper({ children }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };

const LIST = [
  { id: 1, type: "paw", read_at: null },
  { id: 2, type: "follow", read_at: null },
  { id: 3, type: "bark", read_at: "2026-12-01T10:00:00.000Z" },
];
function seed(client) {
  client.setQueryData(["notifications"], LIST);
  client.setQueryData(["notifications", "unread-count"], 2);
}
const list = (client) => client.getQueryData(["notifications"]);
const unread = (client) => client.getQueryData(["notifications", "unread-count"]);

// A request that only settles when the test says so, to look at the screen while it is in flight.
function pendingFetch() {
  let settle;
  global.fetch = jest.fn(() => new Promise((resolve) => { settle = resolve; }));
  return (ok) => settle({ ok, status: ok ? 200 : 500, json: async () => ({ ok }) });
}

afterEach(() => jest.restoreAllMocks());

describe("mark as read is instant", () => {
  test("Mark all as read: every row reads as read and the badge is 0 BEFORE the server answers", async () => {
    const client = makeClient();
    seed(client);
    const settle = pendingFetch();
    const { result } = renderHook(() => useMarkNotificationsRead(), { wrapper: wrap(client) });
    act(() => result.current.mutate({ all: true }));
    await waitFor(() => expect(list(client).every((n) => n.read_at)).toBe(true));
    expect(unread(client)).toBe(0);
    expect(list(client)[2].read_at).toBe("2026-12-01T10:00:00.000Z"); // an already-read row keeps its time
    await act(async () => settle(true));
    expect(global.fetch).toHaveBeenCalledWith("/api/notifications/read", expect.objectContaining({ method: "POST" }));
  });

  test("one row: only that row, and the badge drops by one", async () => {
    const client = makeClient();
    seed(client);
    pendingFetch();
    const { result } = renderHook(() => useMarkNotificationsRead(), { wrapper: wrap(client) });
    act(() => result.current.mutate({ ids: [2] }));
    await waitFor(() => expect(list(client)[1].read_at).not.toBeNull());
    expect(list(client)[0].read_at).toBeNull();
    expect(unread(client)).toBe(1);
  });

  test("a failed request puts the rows and the badge back", async () => {
    const client = makeClient();
    seed(client);
    const settle = pendingFetch();
    const { result } = renderHook(() => useMarkNotificationsRead(), { wrapper: wrap(client) });
    act(() => result.current.mutate({ all: true }));
    await waitFor(() => expect(unread(client)).toBe(0));
    await act(async () => settle(false));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(list(client)).toEqual(LIST);
    expect(unread(client)).toBe(2);
  });
});

describe("swipe-to-delete is instant", () => {
  test("the row leaves the list and an unread one leaves the badge BEFORE the server answers", async () => {
    const client = makeClient();
    seed(client);
    const settle = pendingFetch();
    const { result } = renderHook(() => useDeleteNotifications(), { wrapper: wrap(client) });
    act(() => result.current.mutate({ ids: [1] }));
    await waitFor(() => expect(list(client).map((n) => n.id)).toEqual([2, 3]));
    expect(unread(client)).toBe(1);
    await act(async () => settle(true));
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/notifications/delete",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ ids: [1] }) }),
    );
  });

  test("deleting a read row leaves the badge alone", async () => {
    const client = makeClient();
    seed(client);
    pendingFetch();
    const { result } = renderHook(() => useDeleteNotifications(), { wrapper: wrap(client) });
    act(() => result.current.mutate({ ids: [3] }));
    await waitFor(() => expect(list(client)).toHaveLength(2));
    expect(unread(client)).toBe(2);
  });

  test("a failed delete brings the row back", async () => {
    const client = makeClient();
    seed(client);
    const settle = pendingFetch();
    const { result } = renderHook(() => useDeleteNotifications(), { wrapper: wrap(client) });
    act(() => result.current.mutate({ ids: [1] }));
    await waitFor(() => expect(list(client)).toHaveLength(2));
    await act(async () => settle(false));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(list(client)).toEqual(LIST);
    expect(unread(client)).toBe(2);
  });
});
