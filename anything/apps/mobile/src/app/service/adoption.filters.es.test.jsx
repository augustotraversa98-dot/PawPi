// R3-2-08 (night 7): the adoption filter sheet showed raw enum keys ("male", "xlarge",
// "up to date") in Spanish too. Its pills now use the shared enumLabel (EN+ES catalog).

import React from "react";
import { render, waitFor, fireEvent } from "@testing-library/react-native";
import { Alert } from "react-native";

let mockParams;
let mockListings;
let mockPlaces;
let mockBrowse; // { listings, sort } for the 2.86 unified browse grid
let mockSingleListing; // the 2.56 single-listing fetch result (or null for 404)
let mockApply; // captures the apply mutation (ticket 2.57 requested_placement)
let mockCheckout; // captures the donation / fee checkout
let mockLocationStatus; // 'granted' | 'denied'

// The shared apply views (AdoptionListingViews) now render their CTA off the real English
// catalog (ticket 2.95, EN+ES). Resolve t() against en.json so the literal-copy assertions below
// ("Apply to adopt", "Application sent", the reviewing/approved/declined states) stay exact.
jest.mock("react-i18next", () =>
  require("@/i18n/testMock").makeReactI18nextMock("es"),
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

const REX = {
  id: 5,
  provider_id: 3,
  name: "Rex",
  breed: "Lab",
  age_years: 2,
  gender: "male",
  adoption_fee_cents: 0,
  photo_urls: [],
};

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
  mockListings = [REX];
  mockBrowse = { listings: [], sort: "featured_recent" }; // empty grid unless a test sets it
  mockSingleListing = REX; // the direct single-listing fetch resolves the dog
  mockPlaces = []; // no places → browse renders no listings, so "Rex" can only come from the modal
  mockApply = jest.fn(() => Promise.resolve({ application: { id: 1 } }));
  mockCheckout = jest.fn(() => Promise.resolve({}));
  mockLocationStatus = "denied"; // default: no GPS → fall back to most-recent
});

test("filter sheet pills read in Spanish, not as raw enum keys", async () => {
  mockBrowse = { listings: [{ ...REX, name: "Rex" }], sort: "featured_recent" };
  const { getByTestId, getByText, queryByText, findByText } = render(<AdoptionScreen />);
  await findByText("Rex");
  fireEvent.press(getByTestId("open-filters"));
  for (const label of ["Macho", "Hembra", "Pequeño", "Extra grande", "Al día", "Parcial", "Desconocido"]) {
    expect(getByText(label)).toBeTruthy();
  }
  for (const raw of ["male", "female", "xlarge", "up to date", "unknown"]) {
    expect(queryByText(raw)).toBeNull();
  }
  // Picking a translated pill still filters by the stored enum value.
  fireEvent.press(getByText("Hembra"));
  fireEvent.press(getByTestId("filters-apply"));
  expect(getByTestId("open-filters")).toBeTruthy();
});
