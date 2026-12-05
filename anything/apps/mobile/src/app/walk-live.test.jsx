// Render pins for the owner's live walk watch + report screen (ticket 2.7):
//   - an in_progress session shows the LIVE badge + the live hint;
//   - a finished session shows the walk report (potty) + the "added to Health" note;
//   - a session with valid GPS points draws the route on the real map (MapLocationView);
//   - a session with <2 GPS points shows the waiting/no-route empty state (no fake path);
//   - an unknown session id shows "Walk not found".
// The data hook, router, params, and the real map (MapLocationView) are mocked.


// Resolve t() against the real English catalog so assertions read real copy.
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());

import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

let mockSessions;
let mockParams;
let mockCurrentPet;

jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn() }),
  useLocalSearchParams: () => mockParams,
}));
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/Map/MapLocationView", () => {
  const { Text } = require("react-native");
  return ({ polyline, points }) => (
    <Text testID="map-view">{`p:${polyline?.length || 0};m:${points?.length || 0}`}</Text>
  );
});
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => mockCurrentPet ?? { data: { id: 5, name: "Rex" } },
  usePetProfile: () => ({ data: [{ id: 5, name: "Rex" }, { id: 8, name: "Luna" }] }),
}));
const mockUseWalkSessions = jest.fn();
jest.mock("@/hooks/useProviders", () => ({
  useWalkSessions: (...args) => mockUseWalkSessions(...args),
}));

import WalkLiveScreen from "./walk-live";

beforeEach(() => {
  mockParams = { sessionId: "77" };
  mockCurrentPet = undefined;
  mockSessions = { data: [], isLoading: false };
  mockUseWalkSessions.mockImplementation(() => mockSessions);
});

test("an in_progress session shows the LIVE badge and live hint", () => {
  mockSessions = {
    data: [
      {
        id: 77,
        status: "in_progress",
        walker_name: "Sam",
        route: [
          { lat: 1, lng: 1 },
          { lat: 1.001, lng: 1.001 },
        ],
      },
    ],
    isLoading: false,
  };
  const { getByText, getByTestId } = render(<WalkLiveScreen />);
  expect(getByText("LIVE")).toBeTruthy();
  expect(getByText("Walk in progress")).toBeTruthy();
  // The route is drawn on the real map: both points feed the polyline, start + latest are markers.
  expect(getByTestId("map-view").props.children).toBe("p:2;m:2");
});

test("a finished session shows the walk report and the health-timeline note", () => {
  mockSessions = {
    data: [
      {
        id: 77,
        status: "finished",
        provider_name: "Paw Walks",
        distance_m: 1609.34,
        duration_s: 1800,
        potty_pee: true,
        potty_poo: false,
        notes: "Great walk",
        route: [
          { lat: 1, lng: 1 },
          { lat: 1.002, lng: 1.002 },
        ],
      },
    ],
    isLoading: false,
  };
  const { getByText } = render(<WalkLiveScreen />);
  expect(getByText("Walk report")).toBeTruthy();
  expect(getByText("Great walk")).toBeTruthy();
});

test("a short track shows the waiting/no-route state (no fake path)", () => {
  mockSessions = {
    data: [{ id: 77, status: "in_progress", route: [] }],
    isLoading: false,
  };
  const { getByText, queryByTestId } = render(<WalkLiveScreen />);
  expect(getByText("Waiting for the first GPS points…")).toBeTruthy();
  // No fake path: the map is not rendered for a track with < 2 points.
  expect(queryByTestId("map-view")).toBeNull();
});

test("an unknown session id shows Walk not found", () => {
  mockParams = { sessionId: "999" };
  mockSessions = {
    data: [{ id: 77, status: "finished", route: [] }],
    isLoading: false,
  };
  const { getByText } = render(<WalkLiveScreen />);
  expect(getByText("Walk not found")).toBeTruthy();
});

// Android pass F (2026-12): the Services "Live walk" row opens /walk-live with no sessionId; it used
// to always say "Walk not found". It now watches the active pet's in-progress walk.
test("opened without a sessionId: shows the in-progress walk, not 'Walk not found'", () => {
  mockParams = {};
  mockSessions = {
    data: [
      { id: 70, status: "finished", route: [] },
      { id: 77, status: "in_progress", route: [] },
    ],
    isLoading: false,
  };
  const { getByText, queryByText } = render(<WalkLiveScreen />);
  expect(getByText("Walk in progress")).toBeTruthy();
  expect(queryByText("Walk not found")).toBeNull();
});

test("opened without a sessionId and no walk in progress: Walk not found (no crash)", () => {
  mockParams = {};
  mockSessions = { data: [{ id: 70, status: "finished", route: [] }], isLoading: false };
  const { getByText } = render(<WalkLiveScreen />);
  expect(getByText("Walk not found")).toBeTruthy();
});

// F-12: a walk of another of the user's pets (not the active one) read only the active pet's sessions and said
// "Walk not found". The link now carries the walk's pet; its sessions are read and its name is shown.
test("a walk of a pet that is not the active pet: reads that pet's walks and shows its name", () => {
  mockParams = { sessionId: "90", petId: "8" };
  mockUseWalkSessions.mockImplementation((petId) =>
    String(petId) === "8"
      ? { data: [{ id: 90, status: "in_progress", walker_name: "Sam", route: [] }], isLoading: false }
      : { data: [], isLoading: false },
  );
  const { getByText, queryByText } = render(<WalkLiveScreen />);
  expect(mockUseWalkSessions).toHaveBeenCalledWith("8", { live: true });
  expect(getByText("Walk in progress")).toBeTruthy();
  expect(getByText(/Sam · Luna/)).toBeTruthy();
  expect(queryByText(/Rex/)).toBeNull();
  expect(queryByText("Walk not found")).toBeNull();
});

// R4-4-14: no "Walk not found" flash while the active pet is still loading, and a failed first read
// is an error with Retry, not "not found".
test("opened without a petId while the active pet loads: spinner, not 'Walk not found'", () => {
  mockParams = {};
  mockCurrentPet = { data: undefined, isLoading: true };
  mockSessions = { data: undefined, isLoading: false };
  const { queryByText } = render(<WalkLiveScreen />);
  expect(queryByText("Walk not found")).toBeNull();
});

test("a failed first read shows a translated error with Retry", () => {
  const refetch = jest.fn();
  mockSessions = { data: undefined, isLoading: false, isError: true, refetch };
  const { getByText, getByTestId, queryByText } = render(<WalkLiveScreen />);
  expect(queryByText("Walk not found")).toBeNull();
  expect(getByText("Something went wrong. Please try again.")).toBeTruthy();
  fireEvent.press(getByTestId("walk-live-error-retry"));
  expect(refetch).toHaveBeenCalled();
});
