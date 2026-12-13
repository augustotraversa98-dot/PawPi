// QA night 2026-12-05 (Android): a dog opened from Adopción > Favoritos showed only breed + "Gratis" (the favorites
// row has no age/sex/size/vaccination/fee, and the fee was hard-coded to 0). Favorites now open the full listing,
// like a deep link; a dog that is no longer listed shows the "no longer available" notice.
import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";

let mockParams;
let mockListings;
let mockPlaces;
let mockBrowse;
let mockSingleListing;
let mockApply;
let mockCheckout;
let mockLocationStatus;
let mockFavorites;
let mockListingCalls;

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
  getCurrentPositionAsync: () => Promise.resolve({ coords: { latitude: 40.7, longitude: -74 } }),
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
  useAdoptableListing: (providerId, listingId) => {
    mockListingCalls.push([providerId, listingId]);
    return providerId && listingId
      ? { data: mockSingleListing, isLoading: false, isFetched: true }
      : { data: undefined, isLoading: false, isFetched: false };
  },
  useApplyForAdoption: () => ({ mutateAsync: mockApply, isPending: false }),
  useMyAdoptionApplications: () => ({ data: [] }),
  useAdoptionFavorites: () => ({ data: mockFavorites, isLoading: false, isError: false, refetch: jest.fn() }),
  useToggleAdoptionFavorite: () => ({ mutate: jest.fn() }),
  useAdoptionCheckout: () => ({ mutateAsync: mockCheckout }),
  useDonationOptions: () => ({ data: { mercadopago: true, transfer: null } }),
  useStartThread: () => ({ mutate: jest.fn(), isPending: false }),
}));

import AdoptionScreen from "./adoption";

const ROCCO_FULL = {
  id: 8,
  provider_id: 3,
  provider_name: "Refugio Sur",
  name: "Rocco",
  breed: "Mestizo",
  age_years: 2,
  gender: "male",
  size: "medium",
  adoption_fee_cents: 150000,
  photo_urls: [],
};

beforeEach(() => {
  mockParams = { tab: "favorites" };
  mockListings = [];
  mockPlaces = [];
  mockBrowse = { listings: [], sort: "featured_recent" };
  mockApply = jest.fn();
  mockCheckout = jest.fn();
  mockLocationStatus = "denied";
  mockListingCalls = [];
  mockFavorites = [
    { id: 1, listing_id: 8, provider_id: 3, listing_name: "Rocco", listing_breed: "Mestizo", provider_name: "Refugio Sur", listing_photo_urls: [] },
  ];
  mockSingleListing = ROCCO_FULL;
});

test("opening Favoritos shows the saved list and opens no dog on its own (iOS build 50)", () => {
  const { getByText, queryByText } = render(<AdoptionScreen />);
  expect(getByText("Rocco")).toBeTruthy();
  expect(queryByText("Apply to adopt")).toBeNull();
  expect(mockListingCalls.every(([p, l]) => !p && !l)).toBe(true);
});

test("a saved dog opens its full listing (sex, size, the real fee), not the thin favorites row", async () => {
  const { getByText, findByText, queryByText } = render(<AdoptionScreen />);
  expect(queryByText("Apply to adopt")).toBeNull();
  fireEvent.press(getByText("Rocco"));
  expect(await findByText("Apply to adopt")).toBeTruthy();
  expect(mockListingCalls).toContainEqual(["3", "8"]);
  expect(getByText("Male")).toBeTruthy();
  expect(getByText("Medium")).toBeTruthy();
  expect(queryByText("Free")).toBeNull(); // the fee was hard-coded to 0 before
});

test("a saved dog that is no longer listed shows the notice instead of a stale detail", async () => {
  mockSingleListing = null;
  const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  const { getByText, queryByText } = render(<AdoptionScreen />);
  fireEvent.press(getByText("Rocco"));
  await waitFor(() => expect(alertSpy).toHaveBeenCalled());
  expect(queryByText("Apply to adopt")).toBeNull();
  alertSpy.mockRestore();
});
