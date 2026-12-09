// QA night 2026-12-05 (Android device):
// N-25: location permission GRANTED but no fix (location off / GPS timeout) showed "Allow location to
//       find places near you · Open settings", pointing at a permission the user had already given.
// N-24: searching an area with no results ("Palermo") replaced the whole screen with "No providers
//       yet": the filter bar disappeared, so the area could not be changed back.

import React from "react";
import { render, waitFor, act, fireEvent } from "@testing-library/react-native";

let mockUnread = 0;
const mockPush = jest.fn();
const mockReq = jest.fn();
const mockPos = jest.fn();
const mockEmptyQ = { data: [], isLoading: false, refetch: jest.fn() };

jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: mockPush }),
  useLocalSearchParams: () => ({}),
}));
jest.mock("react-i18next", () =>
  require("@/i18n/testMock").makeReactI18nextMock(),
);
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/RefreshableScrollView", () => {
  const { View } = require("react-native");
  return { RefreshableScrollView: ({ children }) => <View>{children}</View> };
});
jest.mock("expo-location", () => ({
  requestForegroundPermissionsAsync: (...a) => mockReq(...a),
  // H-09: the screen checks the current permission first and explains why before asking.
  getForegroundPermissionsAsync: (...a) => mockReq(...a),
  getCurrentPositionAsync: (...a) => mockPos(...a),
}));
jest.mock("@/hooks/useProviders", () => ({
  useUnreadCount: () => ({ data: mockUnread }),
  useMyBookings: () => ({
    data: { upcoming: [], past: [] },
    isLoading: false,
    refetch: jest.fn(),
  }),
  useWalkSessions: () => mockEmptyQ,
  useDaycareStays: () => mockEmptyQ,
  useSittingVisits: () => mockEmptyQ,
  useShopOrders: () => mockEmptyQ,
  useShopSubscriptions: () => mockEmptyQ,
}));
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: { id: 1 } }),
}));
jest.mock("@/hooks/usePlaces", () => ({
  useSavedPlaces: () => mockEmptyQ,
}));
jest.mock("@/hooks/useIsWideScreen", () => ({
  useIsWideScreen: () => false,
}));
jest.mock("@/components/Map/MapLocationView", () => {
  const { View } = require("react-native");
  return ({ testID }) => <View testID={testID} />;
});
const mockGeocode = jest.fn();
jest.mock("@/utils/geocoding", () => ({
  ...jest.requireActual("@/utils/geocoding"),
  geocodeLocation: (...a) => mockGeocode(...a),
}));
jest.mock("@gorhom/bottom-sheet", () => {
  const React = require("react");
  const { View } = require("react-native");
  const BottomSheet = React.forwardRef(({ children }, ref) => {
    React.useImperativeHandle(ref, () => ({ snapToIndex: jest.fn() }));
    return <View>{children}</View>;
  });
  return {
    __esModule: true,
    default: BottomSheet,
    BottomSheetScrollView: ({ children }) => <View>{children}</View>,
  };
});


import ServicesDiscovery from "@/components/Services/ServicesDiscovery";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";


const items = [{ type: "provider", id: 1, slug: "a", name: "A Co", capabilities: ["vet"] }];
const discoverUrls = () =>
  global.fetch.mock.calls.map(([u]) => String(u)).filter((u) => u.startsWith("/api/services/discover"));

function renderDiscovery() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ServicesDiscovery variant="landing" showHeader={false} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  require("@/testing/locationRationale").answerLocationRationale("continue");
  mockReq.mockReset();
  mockPos.mockReset();
  mockGeocode.mockReset();
  global.fetch = jest.fn(async (url) => ({
    ok: true,
    // A radius-bounded (searched area) request finds nothing; the plain directory has one item.
    json: async () => ({ items: String(url).includes("radius=") ? [] : items }),
  }));
});

test("granted but no position fix: the list loads with no 'allow location' banner (N-25)", async () => {
  mockReq.mockResolvedValue({ status: "granted" });
  mockPos.mockRejectedValue(new Error("Current location is unavailable"));
  const { findByTestId, queryByTestId } = renderDiscovery();
  await findByTestId("discover-card-1");
  expect(queryByTestId("discover-denied-banner")).toBeNull();
  expect(queryByTestId("discover-location-unavailable")).toBeNull();
  expect(discoverUrls()[0]).toBe("/api/services/discover");
});

test("a real denial still shows the banner with Open settings", async () => {
  mockReq.mockResolvedValue({ status: "denied" });
  const { findByTestId } = renderDiscovery();
  await findByTestId("discover-card-1");
  await findByTestId("discover-denied-banner");
  await findByTestId("discover-denied-open-settings");
});

test("'Search near me' without a fix says the location is unavailable, not denied (N-25)", async () => {
  mockReq.mockResolvedValue({ status: "granted" });
  mockPos.mockResolvedValueOnce({ coords: { latitude: -34.6, longitude: -58.4 } });
  const { findByTestId, getByTestId, queryByTestId } = renderDiscovery();
  await findByTestId("discover-card-1");

  mockPos.mockRejectedValueOnce(new Error("Current location is unavailable"));
  fireEvent.press(getByTestId("discover-filter-area"));
  await act(async () => {
    fireEvent.press(getByTestId("discover-areaopt-near"));
  });
  await findByTestId("discover-location-unavailable");
  expect(queryByTestId("discover-denied-banner")).toBeNull();
});

test("an area with no results keeps the filter bar and offers Clear filters (N-24)", async () => {
  mockReq.mockResolvedValue({ status: "denied" });
  mockGeocode.mockResolvedValue({ lat: 38.1, lng: 13.36, label: "Palermo" });
  const { findByTestId, getByTestId, queryByTestId } = renderDiscovery();
  await findByTestId("discover-card-1");

  fireEvent.press(getByTestId("discover-filter-area"));
  fireEvent.changeText(getByTestId("discover-location-input"), "Palermo");
  await act(async () => {
    fireEvent(getByTestId("discover-location-input"), "submitEditing");
  });

  await findByTestId("discover-no-results");
  expect(discoverUrls().some((u) => u.includes("radius="))).toBe(true);
  expect(queryByTestId("discover-empty")).toBeNull();
  expect(getByTestId("discover-filter-area")).toBeTruthy();

  // Clear filters drops the area and the directory comes back, unlocated (no stale Palermo coords).
  await act(async () => {
    fireEvent.press(getByTestId("discover-clear-filters"));
  });
  await findByTestId("discover-card-1");
  expect(discoverUrls().at(-1)).toBe("/api/services/discover");
});

test("leaving a searched area measures distances from the device again, not the searched place (N-27)", async () => {
  mockReq.mockResolvedValue({ status: "granted" });
  mockPos.mockResolvedValue({ coords: { latitude: -34.6, longitude: -58.4 } });
  mockGeocode.mockResolvedValue({ lat: 38.1, lng: 13.36, label: "Palermo" });
  const { findByTestId, getByTestId } = renderDiscovery();
  await findByTestId("discover-card-1");
  expect(discoverUrls().at(-1)).toBe("/api/services/discover?lat=-34.6&lng=-58.4");

  fireEvent.press(getByTestId("discover-filter-area"));
  fireEvent.changeText(getByTestId("discover-location-input"), "Palermo");
  await act(async () => {
    fireEvent(getByTestId("discover-location-input"), "submitEditing");
  });
  await findByTestId("discover-no-results");
  expect(discoverUrls().at(-1)).toContain("lat=38.1");

  // Area picker → "All areas".
  fireEvent.press(getByTestId("discover-filter-area"));
  await act(async () => {
    fireEvent.press(getByTestId("discover-areaopt-all"));
  });
  await findByTestId("discover-card-1");
  expect(discoverUrls().at(-1)).toBe("/api/services/discover?lat=-34.6&lng=-58.4");
});

test("an empty directory with no area still shows the 'no providers yet' state", async () => {
  mockReq.mockResolvedValue({ status: "denied" });
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ items: [] }) }));
  const { findByTestId } = renderDiscovery();
  await findByTestId("discover-empty");
});
