// Remembered progress: on a cold start the live reads land one by one, so the card used to open at 0%
// and tick itself off on every launch. Items seen done before must be ticked from the first render,
// newly-done items are persisted per user + pet, and a pet that finished everything is retired.
import React from "react";
import { renderHook, waitFor } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mockStore = {};
jest.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k) => k }) }));
jest.mock("@react-native-async-storage/async-storage", () => ({
  getItem: jest.fn(async (k) => (k in mockStore ? mockStore[k] : null)),
  setItem: jest.fn(async (k, v) => {
    mockStore[k] = v;
  }),
}));
jest.mock("@/utils/auth/store", () => ({
  useAuthStore: (sel) => sel({ auth: { user: { id: "u1" } } }),
}));
let mockPet = { id: 7, name: "Mango" };
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: mockPet }),
}));
let mockLogs = [];
jest.mock("@/hooks/useFetchHealthData", () => ({
  useFoodLogs: () => ({ data: { logs: mockLogs } }),
}));
let mockProfile; // undefined = still loading
jest.mock("@/hooks/usePetSocialProfile", () => ({
  usePetSocialProfile: () => ({ data: mockProfile, isFetched: mockProfile !== undefined }),
}));
jest.mock("@/utils/notifications", () => ({
  getNotificationPermissionGranted: jest.fn(async () => false),
  requestNotificationPermissions: jest.fn(async () => false),
  ensureDailyReturnReminder: jest.fn(),
}));
jest.mock("@/utils/engagementNotifications", () => ({ maybeArmReminderSetupNudge: jest.fn() }));

import { useGettingStarted } from "./useGettingStarted";
import { memoryKey } from "@/utils/gettingStartedMemory";

function wrapper({ children }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const KEY = memoryKey("u1", 7);

beforeEach(() => {
  for (const k of Object.keys(mockStore)) delete mockStore[k];
  mockLogs = [];
  mockProfile = { stats: { totalPosts: 0 } };
  mockPet = { id: 7, name: "Mango" };
  mockRoutines = [];
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ routines: mockRoutines }) }));
});
let mockRoutines = [];

test("nothing is shown while a live read is still loading (no half-ticked flash)", async () => {
  mockProfile = undefined; // posts read still loading
  mockStore[KEY] = JSON.stringify({ done: ["reminder", "post", "notifications"], retired: false });
  const { result } = renderHook(() => useGettingStarted(), { wrapper });
  await waitFor(() => expect(global.fetch).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r, 20));
  expect(result.current.progressReady).toBe(false);
});

test("once every read has answered, remembered + live items are ticked together", async () => {
  mockStore[KEY] = JSON.stringify({ done: ["reminder", "post", "notifications"], retired: false });
  const { result } = renderHook(() => useGettingStarted(), { wrapper });
  await waitFor(() => expect(result.current.progressReady).toBe(true));
  expect(result.current.activation.completed).toBe(3);
  expect(result.current.retired).toBe(false);
});

test("the reported bug: nothing remembered (new build / reinstall / new sign-in) but the pet already did everything", async () => {
  mockLogs = [{ id: 1 }];
  mockProfile = { stats: { totalPosts: 2 } };
  mockRoutines = [{ id: 1 }];
  const notifications = require("@/utils/notifications");
  notifications.getNotificationPermissionGranted.mockResolvedValueOnce(true);
  mockPet = { id: 7, name: "Mango", breed: "Mix", gender: "male", weight: 10, birthday: "2022-01-01" };
  const { result } = renderHook(() => useGettingStarted(), { wrapper });
  await waitFor(() => expect(result.current.progressReady).toBe(true));
  // The first state the card can see is already complete, so it renders nothing (GettingStartedCard test),
  // and the pet is remembered as retired for every later launch.
  expect(result.current.activation.isComplete).toBe(true);
  await waitFor(() => expect(JSON.parse(mockStore[KEY]).retired).toBe(true));
});

test("newly-done live items are persisted for this user + pet", async () => {
  mockLogs = [{ id: 1 }];
  const { result } = renderHook(() => useGettingStarted(), { wrapper });
  await waitFor(() => expect(result.current.progressReady).toBe(true));
  await waitFor(() => expect(JSON.parse(mockStore[KEY]).done).toEqual(["meal"]));
});

test("a pet that completed everything before is retired", async () => {
  mockStore[KEY] = JSON.stringify({
    done: ["profile", "reminder", "meal", "post", "notifications"],
    retired: true,
  });
  const { result } = renderHook(() => useGettingStarted(), { wrapper });
  await waitFor(() => expect(result.current.progressReady).toBe(true));
  expect(result.current.retired).toBe(true);
  expect(result.current.activation.isComplete).toBe(true);
});
