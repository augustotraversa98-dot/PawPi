// The Feed lock when the owner-posted-today read has NO answer (it failed: an offline launch, a flaky connection). It used to
// default to "has not posted", so a user who had already posted today got the locked Feed. Unknown must not lock when the
// Feed itself shows the server's answer: another owner's moment sent WITH its media (not `locked`) means the viewer posted.
import React from "react";
import { renderHook, waitFor } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getLocalPostDateString } from "@/utils/dateUtils";

let mockPets;
let mockPosts;
jest.mock("./usePetProfile", () => ({
  useCurrentPet: () => ({ data: mockPets?.[0], isLoading: false, hasPet: !!mockPets?.length }),
  usePetProfile: () => ({ data: mockPets }),
}));
jest.mock("./useFeedPosts", () => ({
  useFeedPosts: () => ({ data: mockPosts, isLoading: false, isError: false, refetch: jest.fn() }),
  useCreatePost: () => ({ mutateAsync: jest.fn() }),
  useDeletePost: () => ({ mutateAsync: jest.fn() }),
  useTogglePaw: () => ({ mutateAsync: jest.fn() }),
}));
jest.mock("@/utils/useUpload", () => ({ useUpload: () => [jest.fn(), { loading: false }] }));
jest.mock("@/utils/auth/useUser", () => () => ({ data: null }));
jest.mock("expo-video-thumbnails", () => ({}));

import { useFeedData } from "./useFeedData";

const own = { id: 1, name: "Rex", is_shared: false, access_role: "owner" };
const today = () => getLocalPostDateString();
// Another owner's moment as GET /api/posts sends it: with its media once the viewer posted, redacted + locked before.
const friendMoment = { id: 202, pet_id: 2, is_daily_update: true, post_date: today(), image_url: "https://x/2.jpg" };
const friendMomentLocked = { ...friendMoment, image_url: null, locked: true };
const businessPost = { id: 303, item_type: "provider_post", pet_id: null, image_url: "https://x/3.jpg" };

let ownerStatus; // "fail" | true | false
let qc;
beforeEach(() => {
  mockPets = [own];
  mockPosts = [];
  ownerStatus = "fail";
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
  global.fetch = jest.fn(async (url) => {
    if (String(url).startsWith("/api/posts/owner-posted-today")) {
      if (ownerStatus === "fail") return { ok: false, status: 503, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ hasPostedToday: ownerStatus }) };
    }
    return { ok: true, status: 200, json: async () => ({ post: null }) };
  });
});
afterEach(() => {
  qc.clear();
  jest.restoreAllMocks();
});

const render = () =>
  renderHook(() => useFeedData(), {
    wrapper: ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>,
  });
const settled = async (result) => {
  await waitFor(() => expect(qc.getQueryState(["owner-posted-today"])?.status).not.toBe("pending"));
  await waitFor(() => expect(result.current.lockResolving).toBe(false));
  return result.current.feedUnlocked;
};

test("owner read failed + the feed came back unlocked (a friend's moment with media) → not locked", async () => {
  mockPosts = [friendMoment];
  const { result } = render();
  expect(await settled(result)).toBe(true);
});

test("owner read failed + the server locked the friend's moment → locked (the server said so)", async () => {
  mockPosts = [friendMomentLocked];
  const { result } = render();
  expect(await settled(result)).toBe(false);
});

test("a business post (never locked) is no evidence: owner read failed → still locked", async () => {
  mockPosts = [businessPost];
  const { result } = render();
  expect(await settled(result)).toBe(false);
});

test("a known 'has not posted' answer wins over the feed", async () => {
  ownerStatus = false;
  mockPosts = [friendMoment];
  const { result } = render();
  expect(await settled(result)).toBe(false);
});

test("a known 'posted' answer unlocks as before", async () => {
  ownerStatus = true;
  mockPosts = [friendMomentLocked];
  const { result } = render();
  expect(await settled(result)).toBe(true);
});
