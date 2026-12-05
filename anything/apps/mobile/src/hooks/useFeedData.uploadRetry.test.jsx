// Night run 2 (area B): a failed daily-moment upload keeps the photo + caption (Try again), and only one post runs
// at a time. Same harness as useFeedData.householdLock.test.jsx.
import React from "react";
import { renderHook, waitFor, act } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getLocalPostDateString } from "@/utils/dateUtils";

let mockPets;
let mockPosts;
const mockCreatePost = jest.fn();
const mockUpload = jest.fn();
jest.mock("./usePetProfile", () => ({
  useCurrentPet: () => ({ data: mockPets[0], isLoading: false, hasPet: mockPets.length > 0 }),
  usePetProfile: () => ({ data: mockPets }),
}));
jest.mock("./useFeedPosts", () => ({
  useFeedPosts: () => ({ data: mockPosts, isLoading: false, isError: false, refetch: jest.fn() }),
  useCreatePost: () => ({ mutateAsync: mockCreatePost }),
  useDeletePost: () => ({ mutateAsync: jest.fn() }),
  useTogglePaw: () => ({ mutateAsync: jest.fn() }),
}));
jest.mock("@/utils/useUpload", () => ({ useUpload: () => [mockUpload, { loading: false }] }));
jest.mock("@/utils/auth/useUser", () => () => ({ data: null }));
jest.mock("expo-video-thumbnails", () => ({}));

import { useFeedData } from "./useFeedData";

const own = { id: 1, name: "Rex", is_shared: false, access_role: "owner" };
const family = { ...own, is_shared: true, access_role: "family" };
const caregiver = { ...own, is_shared: true, access_role: "caregiver" };
const today = () => getLocalPostDateString();
const momentOf = (petId) => ({ id: 100 + petId, pet_id: petId, is_daily_update: true, post_date: today() });

let householdPosted;
let qc;
beforeEach(() => {
  mockCreatePost.mockReset().mockResolvedValue({});
  mockUpload.mockReset().mockResolvedValue({ url: "https://example.com/new.jpg" });
  mockPets = [caregiver];
  mockPosts = [];
  householdPosted = false;
  qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
  global.fetch = jest.fn(async (url) => {
    const u = String(url);
    if (u.startsWith("/api/posts/owner-posted-today")) {
      return { ok: true, status: 200, json: async () => ({ hasPostedToday: householdPosted }) };
    }
    // today-daily-update answers only for the caller's OWN dog: a member of a shared dog gets 403.
    if (mockPets[0].is_shared) return { ok: false, status: 403, text: async () => "forbidden" };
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

const { Alert } = require("react-native");
let alertSpy;
beforeEach(() => {
  mockPets = [own];
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
});

test("a failed upload offers Try again, which re-sends the same photo and caption", async () => {
  mockUpload.mockReset().mockRejectedValueOnce(new Error("Network request failed"));
  mockUpload.mockResolvedValue({ url: "https://example.com/new.jpg" });
  const { result } = render();
  await waitFor(() => expect(result.current.lockResolving).toBe(false));
  await act(async () => {
    await result.current.handlePost({ uri: "file:///tmp/photo.jpg", caption: "Rex 🐾 ñ" });
  });
  expect(mockCreatePost).not.toHaveBeenCalled();
  expect(alertSpy).toHaveBeenCalledTimes(1);
  const [, body, buttons] = alertSpy.mock.calls[0];
  // Never the raw network text.
  expect(body).not.toMatch(/network request failed/i);
  expect(buttons[0].style).toBe("cancel");
  await act(async () => {
    await buttons[1].onPress();
  });
  expect(mockUpload).toHaveBeenCalledTimes(2);
  expect(mockUpload.mock.calls[1][0].reactNativeAsset.uri).toBe("file:///tmp/photo.jpg");
  expect(mockCreatePost).toHaveBeenCalledTimes(1);
  expect(mockCreatePost.mock.calls[0][0]).toMatchObject({ caption: "Rex 🐾 ñ", image_url: "https://example.com/new.jpg" });
});

test("a second post while the first is still uploading is ignored (no parallel daily uploads)", async () => {
  let finish;
  mockUpload.mockReset().mockImplementation(() => new Promise((r) => (finish = r)));
  const { result } = render();
  await waitFor(() => expect(result.current.lockResolving).toBe(false));
  let first;
  act(() => {
    first = result.current.handlePost({ uri: "file:///a.jpg", caption: "" });
  });
  await act(async () => {
    await result.current.handlePost({ uri: "file:///b.jpg", caption: "" });
  });
  expect(mockUpload).toHaveBeenCalledTimes(1);
  await act(async () => {
    finish({ url: "https://example.com/a.jpg" });
    await first;
  });
  expect(mockCreatePost).toHaveBeenCalledTimes(1);
  expect(mockCreatePost.mock.calls[0][0].caption).toBeNull();
});

test("a caption is posted trimmed, and one of only spaces as no caption (R5-1)", async () => {
  mockUpload.mockReset().mockResolvedValue({ url: "https://example.com/c.jpg" });
  const { result } = render();
  await waitFor(() => expect(result.current.lockResolving).toBe(false));
  await act(async () => {
    await result.current.handlePost({ uri: "file:///c.jpg", caption: "  Paseo con Rex 🐾\n" });
  });
  expect(mockCreatePost.mock.calls[0][0].caption).toBe("Paseo con Rex 🐾");
  mockCreatePost.mockClear();
  await act(async () => {
    await result.current.handlePost({ uri: "file:///d.jpg", caption: "   \n " });
  });
  expect(mockCreatePost.mock.calls[0][0].caption).toBeNull();
});

// R2-B-23 (night 7): the Feed's upload banner needs to know a VIDEO is uploading.
test("uploadingVideo follows the media type of the post being sent", async () => {
  mockUpload.mockReset().mockRejectedValue(new Error("Network request failed"));
  const { result } = render();
  await waitFor(() => expect(result.current.lockResolving).toBe(false));
  expect(result.current.uploadingVideo).toBe(false);
  await act(async () => {
    await result.current.handlePost({ uri: "file:///tmp/clip.mp4", caption: "", mediaType: "video" });
  });
  expect(result.current.uploadingVideo).toBe(true);
  await act(async () => {
    await result.current.handlePost({ uri: "file:///tmp/photo.jpg", caption: "" });
  });
  expect(result.current.uploadingVideo).toBe(false);
});
