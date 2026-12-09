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
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: { id: 7, name: "Mango" } }),
}));
let mockLogs = [];
jest.mock("@/hooks/useFetchHealthData", () => ({
  useFoodLogs: () => ({ data: { logs: mockLogs } }),
}));
jest.mock("@/hooks/usePetSocialProfile", () => ({
  // Still loading on cold start.
  usePetSocialProfile: () => ({ data: undefined }),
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
  global.fetch = jest.fn(() => new Promise(() => {})); // reminders read never lands
});

test("remembered items are ticked as soon as progress is ready, before live reads land", async () => {
  mockStore[KEY] = JSON.stringify({ done: ["reminder", "post", "notifications"], retired: false });
  const { result } = renderHook(() => useGettingStarted(), { wrapper });
  await waitFor(() => expect(result.current.progressReady).toBe(true));
  expect(result.current.activation.completed).toBe(3);
  expect(result.current.retired).toBe(false);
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
