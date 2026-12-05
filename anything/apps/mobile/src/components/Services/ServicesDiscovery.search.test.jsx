// QA night 2026-12-05 N-30 (Android device): Services fetched ONE page (≤200 per source, name order
// when there is no location) and the search box only filtered that page, so in a 3,600-row directory
// anything named after "Ar…" (e.g. "Northside Veterinary Clinic") could never be found by name.
// The typed text (debounced, ≥2 chars) now also asks the server (?q=), whose name matches across the
// whole directory join the page.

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


import ServicesDiscovery, { mergeDiscoverItems } from "@/components/Services/ServicesDiscovery";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";


const base = [
  { type: "place", id: 1, name: "A Comer", category: "vet" },
  { type: "provider", id: 2, name: "Argos", capabilities: ["vet"] },
];
const northside = { type: "provider", id: 9, name: "Northside Veterinary Clinic", capabilities: ["vet"] };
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
  mockReq.mockReset();
  mockPos.mockReset();
  mockReq.mockResolvedValue({ status: "denied" });
  global.fetch = jest.fn(async (url) => ({
    ok: true,
    json: async () => ({
      items: /[?&]q=North/.test(String(url)) ? [northside] : base,
    }),
  }));
});

test("a name outside the first page is found through the server search (N-30)", async () => {
  const { findByTestId, getByPlaceholderText, queryByTestId } = renderDiscovery();
  await findByTestId("discover-card-1");
  expect(discoverUrls()).toEqual(["/api/services/discover"]);

  fireEvent.changeText(getByPlaceholderText("Search services & places"), "Northside");
  expect(queryByTestId("discover-card-9")).toBeNull();
  await findByTestId("discover-card-9", {}, { timeout: 3000 });
  expect(discoverUrls()).toContain("/api/services/discover?q=Northside");
  // The page's own non-matching rows stay filtered out.
  expect(queryByTestId("discover-card-1")).toBeNull();
});

test("one character (or a cleared box) asks the server nothing extra", async () => {
  const { findByTestId, getByPlaceholderText } = renderDiscovery();
  await findByTestId("discover-card-1");
  fireEvent.changeText(getByPlaceholderText("Search services & places"), "A");
  await act(async () => {
    await new Promise((r) => setTimeout(r, 600));
  });
  expect(discoverUrls()).toEqual(["/api/services/discover"]);
});

describe("mergeDiscoverItems", () => {
  it("returns the page untouched when there is nothing extra", () => {
    expect(mergeDiscoverItems(base, null)).toBe(base);
    expect(mergeDiscoverItems(base, [])).toBe(base);
    expect(mergeDiscoverItems(base, [base[0]])).toBe(base);
    expect(mergeDiscoverItems(undefined, null)).toEqual([]);
  });

  it("adds new rows once, in name order without distances", () => {
    const merged = mergeDiscoverItems(base, [base[1], northside, { type: "place", id: 2, name: "Bichos" }]);
    expect(merged.map((it) => `${it.type}-${it.id}`)).toEqual([
      "place-1",
      "provider-2",
      "place-2",
      "provider-9",
    ]);
  });

  it("orders by distance when distances exist", () => {
    const near = [{ type: "place", id: 1, name: "Z", distance_km: 5 }];
    const merged = mergeDiscoverItems(near, [{ type: "place", id: 3, name: "A", distance_km: 1 }]);
    expect(merged.map((it) => it.id)).toEqual([3, 1]);
  });
});
