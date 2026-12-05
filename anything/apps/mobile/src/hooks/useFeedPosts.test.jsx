// Contract for useFeedPosts (Following-first + Suggested feed wiring):
//   - the GET carries the active pet's id as viewerPetId, read from
//     useCurrentPet() inside the hook, so the backend can order the feed
//     Following-first then Suggested (web Prompt 4);
//   - with no active pet (pet-less / still loading) viewerPetId is omitted
//     entirely and the backend serves its global fallback;
//   - the query is keyed on the active pet, so switching pets refetches and
//     re-scopes.
// fetch + useCurrentPet are mocked; no network, no DB.

import React from "react";
import { renderHook, waitFor, act } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  useFeedPosts,
  useTogglePaw,
  useCreatePost,
  useDeletePost,
  useUpdatePostCaption,
} from "./useFeedPosts";

// useFeedPosts reads the active pet via useCurrentPet; stub it per test.
const mockUseCurrentPet = jest.fn();
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => mockUseCurrentPet(),
}));

function makeWrapper(queryClient) {
  return function Wrapper({ children }) {
    return (
      <QueryClientProvider client={queryClient}>
        {children}
      </QueryClientProvider>
    );
  };
}

function makeClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

function lastFetchUrl() {
  const calls = global.fetch.mock.calls;
  return calls[calls.length - 1][0];
}

afterEach(() => {
  jest.restoreAllMocks();
  mockUseCurrentPet.mockReset();
});

describe("useFeedPosts — launch request (no wasted unscoped read)", () => {
  test("waits for the pets list: nothing is fetched while it loads, then exactly ONE scoped request", async () => {
    mockUseCurrentPet.mockReturnValue({ data: null, isLoading: true });
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ posts: [{ id: 1 }] }) }));

    const client = makeClient();
    const { result, rerender } = renderHook(() => useFeedPosts(), { wrapper: makeWrapper(client) });
    await act(async () => {});
    // Before: an UNSCOPED GET /api/posts (no viewerPetId) went out here and was discarded.
    expect(global.fetch).not.toHaveBeenCalled();

    mockUseCurrentPet.mockReturnValue({ data: { id: 4 }, isLoading: false });
    rerender({});
    await waitFor(() => expect(result.current.data).toEqual([{ id: 1 }]));
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(lastFetchUrl()).toContain("viewerPetId=4");
  });

  test("a pet-less account (loaded, no pet) still gets the global fallback feed", async () => {
    mockUseCurrentPet.mockReturnValue({ data: null, isLoading: false });
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ posts: [] }) }));
    const { result } = renderHook(() => useFeedPosts(), { wrapper: makeWrapper(makeClient()) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(lastFetchUrl()).not.toContain("viewerPetId");
  });
});

describe("useFeedPosts", () => {
  test("sends viewerPetId from the active pet and returns posts in endpoint order", async () => {
    mockUseCurrentPet.mockReturnValue({ data: { id: 4, name: "Phoebe" } });
    const ordered = [{ id: 10 }, { id: 11 }]; // Following first, then Suggested
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ posts: ordered }),
    }));

    const { result } = renderHook(() => useFeedPosts(), {
      wrapper: makeWrapper(makeClient()),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const url = lastFetchUrl();
    expect(url).toContain("viewerPetId=4");
    expect(url).toContain("limit=20");
    expect(url).toContain("offset=0");
    // Order is preserved exactly as the endpoint returned it (no re-sort).
    expect(result.current.data).toBe(ordered);
  });

  test("omits viewerPetId when there is no active pet (global fallback)", async () => {
    mockUseCurrentPet.mockReturnValue({ data: null });
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ posts: [] }),
    }));

    const { result } = renderHook(() => useFeedPosts(), {
      wrapper: makeWrapper(makeClient()),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const url = lastFetchUrl();
    expect(url).not.toContain("viewerPetId");
    expect(url).toContain("/api/posts?");
  });

  test("refetches and re-scopes when the active pet changes", async () => {
    mockUseCurrentPet.mockReturnValue({ data: { id: 4, name: "Phoebe" } });
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ posts: [] }),
    }));

    // Share one client so the query key drives the refetch, not a remount.
    const client = makeClient();
    const { rerender } = renderHook(() => useFeedPosts(), {
      wrapper: makeWrapper(client),
    });

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    expect(lastFetchUrl()).toContain("viewerPetId=4");

    // Switch the active pet — the viewerPetId in the query key changes, so the
    // feed fetches again under the new scope.
    mockUseCurrentPet.mockReturnValue({ data: { id: 9, name: "Rex" } });
    rerender();

    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(2));
    expect(lastFetchUrl()).toContain("viewerPetId=9");
  });
});

// Bug fix — "Share your first post" never completes. Creating OR deleting a post
// must invalidate the ["petProfile", …] cache (usePetSocialProfile), because the
// Getting-started checklist reads stats.totalPosts from there. Without it the
// count stayed stale and the item never ticked/un-ticked without an app restart.
describe("useCreatePost / useDeletePost — petProfile cache refresh", () => {
  test("creating a post invalidates the petProfile query", async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ post: { id: 99, pet_id: 4 } }),
    }));
    const client = makeClient();
    const spy = jest.spyOn(client, "invalidateQueries");

    const { result } = renderHook(() => useCreatePost(), {
      wrapper: makeWrapper(client),
    });
    await act(async () => {
      await result.current.mutateAsync({ pet_id: 4, image_url: "x" });
    });

    expect(spy).toHaveBeenCalledWith({ queryKey: ["petProfile"] });
  });

  // Night run 2 (area B): an edited caption showed the old text when the moment was reopened from the dog profile.
  test("editing a caption invalidates the petProfile query", async () => {
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ success: true }) }));
    const client = makeClient();
    const spy = jest.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useUpdatePostCaption(), { wrapper: makeWrapper(client) });
    await act(async () => {
      await result.current.mutateAsync({ postId: 99, caption: "Nuevo título ñ 🐾" });
    });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["petProfile"] });
  });

  test("deleting a post invalidates the petProfile query", async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ success: true }),
    }));
    const client = makeClient();
    const spy = jest.spyOn(client, "invalidateQueries");

    const { result } = renderHook(() => useDeletePost(), {
      wrapper: makeWrapper(client),
    });
    await act(async () => {
      await result.current.mutateAsync(99);
    });

    expect(spy).toHaveBeenCalledWith({ queryKey: ["petProfile"] });
  });

  // Discover tags other owners' tiles `locked` until the viewer has posted today, so posting
  // (or deleting today's post) must refetch it.
  test("creating a post invalidates the discover query", async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({ post: { id: 99, pet_id: 4 } }),
    }));
    const client = makeClient();
    const spy = jest.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useCreatePost(), { wrapper: makeWrapper(client) });
    await act(async () => {
      await result.current.mutateAsync({ pet_id: 4, image_url: "x" });
    });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["discover"] });
  });

  test("deleting a post invalidates the discover query", async () => {
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ success: true }) }));
    const client = makeClient();
    const spy = jest.spyOn(client, "invalidateQueries");
    const { result } = renderHook(() => useDeletePost(), { wrapper: makeWrapper(client) });
    await act(async () => {
      await result.current.mutateAsync(99);
    });
    expect(spy).toHaveBeenCalledWith({ queryKey: ["discover"] });
  });
});

// Feed polish #2 — paw fill + count are ONE source of truth (the shared feed
// cache). A paw/un-paw anywhere flips `user_has_pawed` AND moves `paw_count`
// together in that cache, so a feed card can never show a filled paw over a
// stale "0" (or a hollow paw over a count). These tests pin the shared-cache
// optimistic update the feed card and the detail modal both go through.
describe("useTogglePaw — shared-cache paw sync", () => {
  const feedKey = ["posts", "feed", 20, 0, 4];

  function seedFeed(client, post) {
    client.setQueryData(feedKey, [post]);
  }
  function currentPost(client, id) {
    return client.getQueryData(feedKey).find((p) => p.id === id);
  }

  test("pawing an un-pawed post flips the flag AND increments the count together", async () => {
    mockUseCurrentPet.mockReturnValue({ data: { id: 4 } });
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({}) }));
    const client = makeClient();
    seedFeed(client, { id: 10, user_has_pawed: false, paw_count: 2 });

    const { result } = renderHook(() => useTogglePaw(10), {
      wrapper: makeWrapper(client),
    });

    // isPawed reflects the CURRENT state (not pawed) → POST + optimistic +1.
    await act(async () => {
      await result.current.mutateAsync({ isPawed: false });
    });

    const post = currentPost(client, 10);
    expect(post.user_has_pawed).toBe(true);
    expect(post.paw_count).toBe(3);
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/posts/10/paw",
      expect.objectContaining({ method: "POST" }),
    );
  });

  test("un-pawing flips the flag AND decrements the count together (fixes filled-over-0 desync)", async () => {
    mockUseCurrentPet.mockReturnValue({ data: { id: 4 } });
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({}) }));
    const client = makeClient();
    seedFeed(client, { id: 10, user_has_pawed: true, paw_count: 1 });

    const { result } = renderHook(() => useTogglePaw(10), {
      wrapper: makeWrapper(client),
    });

    // isPawed=true (currently pawed) → DELETE + optimistic -1.
    await act(async () => {
      await result.current.mutateAsync({ isPawed: true });
    });

    const post = currentPost(client, 10);
    // Flag and count move TOGETHER — never a filled paw over 0.
    expect(post.user_has_pawed).toBe(false);
    expect(post.paw_count).toBe(0);
    expect(global.fetch).toHaveBeenCalledWith(
      "/api/posts/10/paw",
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  test("un-pawing never drives the count below zero", async () => {
    mockUseCurrentPet.mockReturnValue({ data: { id: 4 } });
    global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({}) }));
    const client = makeClient();
    // Degenerate seed: flagged pawed but count already 0.
    seedFeed(client, { id: 10, user_has_pawed: true, paw_count: 0 });

    const { result } = renderHook(() => useTogglePaw(10), {
      wrapper: makeWrapper(client),
    });

    await act(async () => {
      await result.current.mutateAsync({ isPawed: true });
    });

    const post = currentPost(client, 10);
    expect(post.user_has_pawed).toBe(false);
    expect(post.paw_count).toBe(0); // clamped, not -1
  });
});

// Perf audit 2026-10-23: a paw tap used to invalidate the whole ["posts"] prefix, refetching the 20-post feed (plus
// streak and barks) after EVERY tap. The optimistic update already shows the result; the feed is only marked stale.
describe("useTogglePaw — no refetch storm after a paw", () => {
  test("a successful paw updates the cache optimistically and does NOT refetch the feed", async () => {
    mockUseCurrentPet.mockReturnValue({ data: { id: 1 }, isLoading: false });
    global.fetch = jest.fn(async (url, init) => {
      if (String(url).includes("/paw")) return { ok: true, json: async () => ({ success: true }) };
      return { ok: true, json: async () => ({ posts: [{ id: 5, paw_count: 2, user_has_pawed: false }] }) };
    });

    const client = makeClient();
    const wrapper = makeWrapper(client);
    const feed = renderHook(() => useFeedPosts(), { wrapper });
    await waitFor(() => expect(feed.result.current.data).toBeTruthy());
    const feedFetches = () => global.fetch.mock.calls.filter(([u]) => String(u).startsWith("/api/posts?")).length;
    expect(feedFetches()).toBe(1);

    const paw = renderHook(() => useTogglePaw(5), { wrapper });
    await act(async () => {
      await paw.result.current.mutateAsync({ isPawed: false });
    });
    await act(async () => {});

    const cached = client.getQueryData(["posts", "feed", 20, 0, 1]);
    expect(cached[0]).toMatchObject({ paw_count: 3, user_has_pawed: true });
    expect(feedFetches()).toBe(1); // still ONE feed request: no refetch after the paw
    expect(client.getQueryState(["posts", "feed", 20, 0, 1]).isInvalidated).toBe(true); // but marked stale
  });

  test("a failed paw rolls the optimistic update back", async () => {
    mockUseCurrentPet.mockReturnValue({ data: { id: 1 }, isLoading: false });
    global.fetch = jest.fn(async (url) => {
      if (String(url).includes("/paw")) return { ok: false, json: async () => ({}) };
      return { ok: true, json: async () => ({ posts: [{ id: 5, paw_count: 2, user_has_pawed: false }] }) };
    });
    const client = makeClient();
    const wrapper = makeWrapper(client);
    const feed = renderHook(() => useFeedPosts(), { wrapper });
    await waitFor(() => expect(feed.result.current.data).toBeTruthy());
    const paw = renderHook(() => useTogglePaw(5), { wrapper });
    await act(async () => {
      await paw.result.current.mutateAsync({ isPawed: false }).catch(() => {});
    });
    expect(client.getQueryData(["posts", "feed", 20, 0, 1])[0]).toMatchObject({ paw_count: 2, user_has_pawed: false });
  });
});
