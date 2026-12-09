// Talk to search: the mic in the Services search bar. What is said lands in the box and is searched straight away,
// through the same reader as typing (utils/searchIntent). Voice is the Smart Entry pipeline (its caps + opt-out).

import React from "react";
import { render, act, fireEvent, waitFor } from "@testing-library/react-native";

let mockUnread = 0;
const mockPush = jest.fn();
const mockStart = jest.fn();
let mockOnText = null;
let mockVoiceAllowed = true;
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


jest.mock("@/hooks/useSmartEntryStatus", () => ({
  useSmartEntryInfo: () => ({
    enabled: true,
    voice: false,
    voiceProvider: null,
    maxSeconds: 60,
    voiceAllowed: mockVoiceAllowed,
  }),
}));
jest.mock("@/hooks/useVoiceInput", () => ({
  useVoiceInput: ({ onText }) => {
    mockOnText = onText;
    return {
      available: true,
      mode: "dictation",
      status: "idle",
      active: false,
      listening: false,
      problem: null,
      start: mockStart,
      stop: jest.fn(),
      cancel: jest.fn(),
      clearProblem: jest.fn(),
    };
  },
}));
jest.mock("@/utils/smartEntry/voiceConsent", () => ({
  hasVoiceConsent: async () => true,
  grantVoiceConsent: async () => true,
}));

import ServicesDiscovery from "@/components/Services/ServicesDiscovery";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { parseAvailabilityQuery } from "@/utils/availabilityQuery";

const directory = [
  { type: "provider", id: 2, name: "Argos", capabilities: ["vet"] },
  { type: "provider", id: 3, name: "Shop Co", capabilities: ["shop"] },
];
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
  mockPush.mockReset();
  mockStart.mockReset();
  mockOnText = null;
  mockVoiceAllowed = true;
  mockReq.mockResolvedValue({ status: "denied" });
  global.fetch = jest.fn(async () => ({ ok: true, json: async () => ({ items: directory }) }));
});

async function say(utils, text) {
  await act(async () => {
    fireEvent.press(utils.getByTestId("discover-voice-mic"));
  });
  await waitFor(() => expect(mockStart).toHaveBeenCalledWith({ base: "", language: expect.any(String) }));
  await act(async () => {
    mockOnText(text);
  });
}

test("spoken 'vet free next Saturday at 10' searches free appointments at that hour", async () => {
  const utils = renderDiscovery();
  await utils.findByTestId("discover-card-2");
  const text = "vet free next Saturday at 10";
  await say(utils, text);
  await waitFor(() => expect(availableUrls().length).toBeGreaterThan(0));
  const url = availableUrls()[0];
  expect(url).toContain(`date=${parseAvailabilityQuery(text).date}`);
  expect(url).toContain("at=10%3A00");
  expect(url).toContain("category=vet");
});

test("a walker asked for on Stores & Vets opens the full Services search with what was said", async () => {
  const utils = renderDiscovery();
  await utils.findByTestId("discover-card-2");
  await say(utils, "walker free Monday 9am near me");
  expect(mockPush).toHaveBeenCalledWith({
    pathname: "/service/discover",
    params: { q: "walker free Monday 9am near me", all: "1" },
  });
});

test("a product ask shows shops until the products search ships", async () => {
  const utils = renderDiscovery();
  await utils.findByTestId("discover-card-2");
  await say(utils, "shop that sells collars");
  await waitFor(() => expect(utils.queryByTestId("discover-card-2")).toBeNull());
  expect(utils.getByTestId("discover-card-3")).toBeTruthy();
});

test("voice is off while anonymous insights sharing is off: the mic opens Settings", async () => {
  mockVoiceAllowed = false;
  const utils = renderDiscovery();
  await utils.findByTestId("discover-card-2");
  fireEvent.press(utils.getByTestId("discover-voice-mic"));
  expect(mockStart).not.toHaveBeenCalled();
  expect(mockPush).toHaveBeenCalledWith("/(tabs)/more/settings");
});
