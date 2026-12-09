// "Free on…" — find businesses with an OPEN appointment slot on a day (GET /api/services/available),
// from the chip + picker or from a typed question like "vets free next Saturday near me" (EN/ES).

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

import { parseAvailabilityQuery, localDateStr } from "@/utils/availabilityQuery";

const directory = [
  { type: "place", id: 1, name: "A Comer", category: "cafe" },
  { type: "provider", id: 2, name: "Argos", capabilities: ["vet"] },
];
const freeVet = {
  type: "provider",
  id: 7,
  slug: "vet-7",
  name: "Open Vet",
  capabilities: ["vet"],
  time_zone: "America/Argentina/Buenos_Aires",
  next_slots: [
    { start: "2026-12-12T12:00:00.000Z", end: "2026-12-12T13:00:00.000Z" },
    { start: "2026-12-12T13:00:00.000Z", end: "2026-12-12T14:00:00.000Z" },
  ],
  open_slot_count: 2,
};
let availableItems = [freeVet];
const availableUrls = () =>
  global.fetch.mock.calls.map(([u]) => String(u)).filter((u) => u.startsWith("/api/services/available"));

function renderDiscovery() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ServicesDiscovery variant="landing" showHeader={false} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  availableItems = [freeVet];
  mockReq.mockReset();
  mockPos.mockReset();
  mockReq.mockResolvedValue({ status: "denied" });
  global.fetch = jest.fn(async (url) => ({
    ok: true,
    json: async () => ({
      items: String(url).startsWith("/api/services/available") ? availableItems : directory,
    }),
  }));
});

test("a typed question becomes the free-appointment search", async () => {
  const { findByTestId, getByPlaceholderText, queryByTestId, findByText } = renderDiscovery();
  await findByTestId("discover-card-1");
  const text = "vets with appointments free next Saturday";
  fireEvent.changeText(getByPlaceholderText("Search services & places"), text);

  const suggestion = await findByTestId("discover-smart-search");
  fireEvent.press(suggestion);

  await findByTestId("discover-card-7");
  const expectedDate = parseAvailabilityQuery(text).date;
  const url = availableUrls()[0];
  expect(url).toContain(`date=${expectedDate}`);
  expect(url).toContain("category=vet");
  expect(url).not.toMatch(/[?&]q=/); // the typed text is never sent
  // The directory rows are replaced by the businesses with an open slot.
  expect(queryByTestId("discover-card-1")).toBeNull();
  expect(queryByTestId("discover-card-2")).toBeNull();
  // Slots show in the business's own zone (12:00Z = 09:00 in Buenos Aires).
  expect(await findByText(/Free 09:00 · 10:00/)).toBeTruthy();
});

test("the chip picker turns it on for a day, and ✕ turns it off", async () => {
  const { findByTestId, getByTestId, queryByTestId } = renderDiscovery();
  await findByTestId("discover-card-1");
  fireEvent.press(getByTestId("discover-freeon"));
  const today = localDateStr(new Date());
  fireEvent.press(await findByTestId(`discover-freeday-${today}`));
  fireEvent.press(getByTestId("discover-freepart-morning"));

  await findByTestId("discover-card-7");
  expect(availableUrls().some((u) => u.includes(`date=${today}`) && u.includes("part=morning"))).toBe(true);

  fireEvent.press(getByTestId("discover-freeon-clear"));
  await findByTestId("discover-card-1");
  expect(queryByTestId("discover-card-7")).toBeNull();
});

test("nobody free → a clear empty state, not 'directory empty'", async () => {
  availableItems = [];
  const { findByTestId, getByTestId, findByText } = renderDiscovery();
  await findByTestId("discover-card-1");
  fireEvent.press(getByTestId("discover-freeon"));
  fireEvent.press(await findByTestId(`discover-freeday-${localDateStr(new Date())}`));
  await findByTestId("discover-no-results");
  expect(await findByText("No free appointments")).toBeTruthy();
});
