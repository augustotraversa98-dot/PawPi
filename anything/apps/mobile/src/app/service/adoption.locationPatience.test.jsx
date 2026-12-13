// QA night 2026-12-05 (Android, no GPS fix): Adoption > Explorar spun ~25 s before showing any dog, waiting on
// getCurrentPositionAsync. Like Services, the list now shows after a short patience window, and a fix that arrives
// later still re-sorts it by distance.
import React from "react";
import { render, act } from "@testing-library/react-native";

let mockParams;
let mockListings;
let mockPlaces;
let mockBrowse;
let mockSingleListing;
let mockApply;
let mockCheckout;
let mockLocationStatus;
let mockPosition;

jest.mock("react-i18next", () =>
  require("@/i18n/testMock").makeReactI18nextMock(),
);
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn() }),
  useLocalSearchParams: () => mockParams,
}));
jest.mock("expo-location", () => ({
  // H-09 helper reads the current permission first: granted → no prompt; denied → refused for good.
  getForegroundPermissionsAsync: () =>
    Promise.resolve({ status: mockLocationStatus, canAskAgain: mockLocationStatus !== "denied" }),
  requestForegroundPermissionsAsync: () => Promise.resolve({ status: mockLocationStatus }),
  getCurrentPositionAsync: () => mockPosition(),
}));
jest.mock("expo-av", () => {
  const { View } = require("react-native");
  return { Video: (props) => <View testID={props.testID} />, ResizeMode: { CONTAIN: "contain" } };
});
jest.mock("@/components/Map/MapLocationView", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: (props) => <View testID={props.testID} /> };
});
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/RefreshableScrollView", () => {
  const { View } = require("react-native");
  return { RefreshableScrollView: ({ children }) => <View>{children}</View> };
});
jest.mock("@/components/Providers/RatingBadge", () => () => null);
jest.mock("@/hooks/useProviders", () => ({
  useDiscoverProviders: () => ({ data: mockPlaces, isLoading: false, isError: false, refetch: jest.fn() }),
  useAdoptableBrowse: () => ({ data: mockBrowse, isLoading: false, isError: false, refetch: jest.fn() }),
  useAdoptableListings: () => ({ data: mockListings, isLoading: false }),
  useAdoptableListing: () => ({
    data: mockSingleListing,
    isLoading: false,
    isFetched: true,
  }),
  useApplyForAdoption: () => ({ mutateAsync: mockApply, isPending: false }),
  useMyAdoptionApplications: () => ({ data: [] }),
  useAdoptionFavorites: () => ({ data: [] }),
  useToggleAdoptionFavorite: () => ({ mutate: jest.fn() }),
  useAdoptionCheckout: () => ({ mutateAsync: mockCheckout }),
  useDonationOptions: () => ({ data: { mercadopago: true, transfer: null } }),
  useStartThread: () => ({ mutate: jest.fn(), isPending: false }),
}));

import AdoptionScreen from "./adoption";

const NINA = { id: 7, provider_id: 3, name: "Nina", breed: "Mestiza", age_years: 3, gender: "female", adoption_fee_cents: 0, photo_urls: [] };

beforeEach(() => {
  jest.useFakeTimers();
  mockParams = {};
  mockListings = [];
  mockPlaces = [];
  mockSingleListing = null;
  mockApply = jest.fn();
  mockCheckout = jest.fn();
  mockLocationStatus = "granted";
  mockBrowse = { listings: [NINA], sort: "featured_recent" };
});
afterEach(() => {
  jest.useRealTimers();
});

test("a GPS fix that never comes doesn't hold the list: the dogs show after the patience window", async () => {
  mockPosition = () => new Promise(() => {}); // no fix, ever (emulator / indoors)
  const { queryByText } = render(<AdoptionScreen />);
  await act(async () => {
    await Promise.resolve();
  });
  expect(queryByText("Nina")).toBeNull(); // still waiting briefly for a fix
  await act(async () => {
    jest.advanceTimersByTime(3000);
  });
  expect(queryByText("Nina")).toBeTruthy();
  expect(queryByText("RECENTLY ADDED")).toBeTruthy();
});

test("a quick fix shows the list at once, without waiting for the window", async () => {
  mockPosition = () => Promise.resolve({ coords: { latitude: -34.58, longitude: -58.42 } });
  const { queryByText } = render(<AdoptionScreen />);
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(queryByText("Nina")).toBeTruthy();
});
