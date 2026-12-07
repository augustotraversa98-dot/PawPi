// R5-2 — stale screens after a write. Each test pins one cache contract found by the
// query-key ↔ mutation map (night run 5): a write must refresh every screen that shows the
// affected data, or the reader must re-read on every opening when its writers can't know its key.
// fetch is mocked; no network.

import React from "react";
import { renderHook, waitFor, act } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: { id: 4, name: "Luna" } }),
}));
jest.mock("@/telemetry/track", () => ({ trackFunnel: jest.fn(), trackFeature: jest.fn() }));

import { useCreatePost, useDeletePost, useUpdatePostCaption } from "./useFeedPosts";
import { useToggleFollow, petProfileKey } from "./usePetSocialProfile";
import { useEmergencyCard } from "./useEmergencyCard";
import { useMyBookings, useBookingDetail } from "./useProviders";

function makeClient() {
  // staleTime 5 min, like the app's client (utils/queryClient.js): without the fixes a remount serves the cache.
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 5 * 60 * 1000 },
      mutations: { retry: false },
    },
  });
}
const wrap = (client) =>
  function Wrapper({ children }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };

const ok = (body) => ({ ok: true, status: 200, json: async () => body });

afterEach(() => {
  jest.restoreAllMocks();
});

function seedPetHistory(client) {
  client.setQueryData(["pet-history", 4], [{ id: 1, caption: "old", post_date: "2025-12-05" }]);
}
const historyIsStale = (client) => client.getQueryState(["pet-history", 4]).isInvalidated;

describe("posts → Memories / Wrapped (['pet-history', petId])", () => {
  test("a new moment marks the pet's post history stale", async () => {
    global.fetch = jest.fn(async () => ok({ post: { id: 9, pet_id: 4 } }));
    const client = makeClient();
    seedPetHistory(client);
    const { result } = renderHook(() => useCreatePost(), { wrapper: wrap(client) });
    await act(async () => {
      await result.current.mutateAsync({ petId: 4, caption: "hi" });
    });
    expect(historyIsStale(client)).toBe(true);
  });

  test("a deleted moment leaves Memories", async () => {
    global.fetch = jest.fn(async () => ok({ ok: true }));
    const client = makeClient();
    seedPetHistory(client);
    const { result } = renderHook(() => useDeletePost(), { wrapper: wrap(client) });
    await act(async () => {
      await result.current.mutateAsync(1);
    });
    expect(historyIsStale(client)).toBe(true);
  });

  test("an edited caption (accents + emoji) is re-read too", async () => {
    global.fetch = jest.fn(async () => ok({ ok: true }));
    const client = makeClient();
    seedPetHistory(client);
    const { result } = renderHook(() => useUpdatePostCaption(), { wrapper: wrap(client) });
    await act(async () => {
      await result.current.mutateAsync({ postId: 1, caption: "Paseo en el río 🐾" });
    });
    expect(historyIsStale(client)).toBe(true);
  });

  test("a failed delete leaves the history alone", async () => {
    global.fetch = jest.fn(async () => ({ ok: false, status: 500, json: async () => ({}) }));
    const client = makeClient();
    seedPetHistory(client);
    const { result } = renderHook(() => useDeletePost(), { wrapper: wrap(client) });
    await act(async () => {
      await result.current.mutateAsync(1).catch(() => {});
    });
    expect(historyIsStale(client)).toBe(false);
  });
});

describe("follow from a dog's profile", () => {
  test("refreshes the viewer's own profile (string vs number ids), the feed and the follow lists", async () => {
    global.fetch = jest.fn(async () => ok({ ok: true }));
    const client = makeClient();
    // The followed dog, opened from a route param (string id).
    client.setQueryData(petProfileKey("7", 4), { isFollowing: false, stats: { followers: 1 } });
    // The viewer's own profile, keyed by the active pet's NUMBER id.
    client.setQueryData(petProfileKey(4, 4), { stats: { following: 0 } });
    client.setQueryData(["posts", "feed", 20, 0, 4], []);
    client.setQueryData(["follows", 4, "following", 4], []);

    const { result } = renderHook(() => useToggleFollow("7"), { wrapper: wrap(client) });
    await act(async () => {
      await result.current.mutateAsync({ isFollowing: false, viewerPetId: 4 });
    });

    expect(client.getQueryState(petProfileKey("7", 4)).isInvalidated).toBe(true);
    expect(client.getQueryState(petProfileKey(4, 4)).isInvalidated).toBe(true);
    expect(client.getQueryState(["posts", "feed", 20, 0, 4]).isInvalidated).toBe(true);
    expect(client.getQueryState(["follows", 4, "following", 4]).isInvalidated).toBe(true);
  });

  test("a failed follow still rolls the optimistic flip back", async () => {
    global.fetch = jest.fn(async () => ({ ok: false, status: 500, json: async () => ({}) }));
    const client = makeClient();
    client.setQueryData(petProfileKey("7", 4), { isFollowing: false, stats: { followers: 1 } });
    const { result } = renderHook(() => useToggleFollow("7"), { wrapper: wrap(client) });
    await act(async () => {
      await result.current.mutateAsync({ isFollowing: false, viewerPetId: 4 }).catch(() => {});
    });
    expect(client.getQueryData(petProfileKey("7", 4))).toEqual({ isFollowing: false, stats: { followers: 1 } });
  });
});

// Readers whose writers live elsewhere (other screens, or the provider's own device) re-read on every opening.
describe("re-read on every opening", () => {
  test("the emergency card shows an allergy added since it was last opened", async () => {
    let allergies = [];
    global.fetch = jest.fn(async () => ok({ card: { id: 1 }, allergies }));
    const client = makeClient();
    const first = renderHook(() => useEmergencyCard("4"), { wrapper: wrap(client) });
    await waitFor(() => expect(first.result.current.isSuccess).toBe(true));
    first.unmount();

    allergies = [{ allergen: "Pollo", severity: "severe" }]; // added in Vet record (which can't know this key)
    const second = renderHook(() => useEmergencyCard("4"), { wrapper: wrap(client) });
    await waitFor(() => expect(second.result.current.data.allergies).toHaveLength(1));
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  test("the emergency card keeps the cached card on screen when the re-read fails", async () => {
    let fail = false;
    global.fetch = jest.fn(async () => (fail ? { ok: false, status: 500, json: async () => ({}) } : ok({ card: { id: 1 }, allergies: [] })));
    const client = makeClient();
    const first = renderHook(() => useEmergencyCard("4"), { wrapper: wrap(client) });
    await waitFor(() => expect(first.result.current.isSuccess).toBe(true));
    first.unmount();
    fail = true;
    const second = renderHook(() => useEmergencyCard("4"), { wrapper: wrap(client) });
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
    expect(second.result.current.data.card).toEqual({ id: 1 });
  });

  test("My bookings shows a status the provider changed since the last opening", async () => {
    let status = "requested";
    global.fetch = jest.fn(async (url) =>
      String(url).startsWith("/api/me/bookings/")
        ? ok({ booking: { id: 3, status } })
        : ok({ upcoming: [{ id: 3, status }], past: [] }),
    );
    const client = makeClient();
    const list = renderHook(() => useMyBookings(), { wrapper: wrap(client) });
    const detail = renderHook(() => useBookingDetail(3), { wrapper: wrap(client) });
    await waitFor(() => expect(list.result.current.isSuccess && detail.result.current.isSuccess).toBe(true));
    list.unmount();
    detail.unmount();

    status = "confirmed";
    const list2 = renderHook(() => useMyBookings(), { wrapper: wrap(client) });
    const detail2 = renderHook(() => useBookingDetail(3), { wrapper: wrap(client) });
    await waitFor(() => expect(list2.result.current.data.upcoming[0].status).toBe("confirmed"));
    await waitFor(() => expect(detail2.result.current.data.status).toBe("confirmed"));
  });
});
