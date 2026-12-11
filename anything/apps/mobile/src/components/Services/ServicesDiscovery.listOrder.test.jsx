import React from "react";
import { render, waitFor, act, fireEvent } from "@testing-library/react-native";

let mockUnread = 0;
const mockPush = jest.fn();
const mockReq = jest.fn();
const mockPos = jest.fn();
const mockPrefetch = jest.fn();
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
  prefetchProviderProfile: (...a) => mockPrefetch(...a),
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


import ServicesDiscovery from "@/components/Services/ServicesDiscovery";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";


const items = [
  { type: "provider", id: 1, slug: "uno", name: "Uno", capabilities: ["vet"] },
  { type: "provider", id: 2, slug: "dos", name: "Dos", capabilities: ["vet"] },
  { type: "provider", id: 3, slug: "tres", name: "Tres", capabilities: ["vet"] },
];

function renderDiscovery() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ServicesDiscovery variant="landing" showHeader={false} />
    </QueryClientProvider>,
  );
}

const cardOrder = (getAllByTestId) =>
  getAllByTestId(/^discover-card-\d+$/).map((n) => n.props.testID);

beforeEach(() => {
  mockPush.mockReset();
  mockPrefetch.mockReset();
  mockReq.mockReset();
  mockReq.mockResolvedValue({ status: "denied" });
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ items }) }));
});

// Tats 2026-12-11: opening a clinic and coming back moved that clinic to the TOP of the list, so the
// person lost their place. The opened card stays highlighted but keeps its position (so the list
// comes back at the same scroll position), and the page's data starts loading as the card is tapped.
test("opening a card keeps the list order and prefetches the business page", async () => {
  const { findByTestId, getAllByTestId, getByTestId } = renderDiscovery();
  await findByTestId("discover-card-3");
  const before = cardOrder(getAllByTestId);
  expect(before).toEqual(["discover-card-1", "discover-card-2", "discover-card-3"]);

  fireEvent.press(getByTestId("discover-card-3"));

  expect(mockPush).toHaveBeenCalledWith({ pathname: "/service/provider", params: { slug: "tres" } });
  expect(mockPrefetch).toHaveBeenCalledWith(expect.anything(), "tres");
  await waitFor(() => expect(cardOrder(getAllByTestId)).toEqual(before));
});
