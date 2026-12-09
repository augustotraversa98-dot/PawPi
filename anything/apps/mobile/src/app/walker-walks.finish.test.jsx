// Walker side of a walk (round 2, area D):
//   - a failed "finish" keeps the walk open (timer + GPS) so the walker can send the report again; it used to close
//     the walk, so the report was lost and the owner kept seeing it "in progress";
//   - location services switched off (permission granted) shows the "location is off" note instead of waiting for
//     GPS forever (G-11), and a throwing watch does the same;
//   - a scheduled request shows its LOCAL time (the raw ISO slice showed UTC, 3 h off in Buenos Aires). The suite
//     runs in Europe/Rome (jest.tz.setup.js); the local hour is read from the runtime zone, not hard-coded.
import React from "react";
import { render, fireEvent, waitFor, act } from "@testing-library/react-native";
import { Alert } from "react-native";

let mockProviders;
let mockBookings;
let mockNearbyRequests;
const mockCheckInAsync = jest.fn();
const mockFinishAsync = jest.fn();
const mockRequestPerm = jest.fn();
const mockWatch = jest.fn();
const mockServicesOn = jest.fn();
const mockRemove = jest.fn();

jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: jest.fn() }),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("expo-location", () => ({
  requestForegroundPermissionsAsync: (...a) => mockRequestPerm(...a),
  hasServicesEnabledAsync: (...a) => mockServicesOn(...a),
  watchPositionAsync: (...a) => mockWatch(...a),
  getCurrentPositionAsync: jest.fn(),
  Accuracy: { Balanced: 3 },
}));
jest.mock("expo-camera", () => {
  const { View } = require("react-native");
  return {
    CameraView: (props) => <View testID="camera-view" {...props} />,
    useCameraPermissions: () => [{ granted: true, canAskAgain: true }, jest.fn()],
  };
});
jest.mock("@/components/RefreshableScrollView", () => {
  const { View } = require("react-native");
  return { RefreshableScrollView: ({ children }) => <View>{children}</View> };
});
// The timer sheet double exposes a Finish button that hands over a 25-minute walk.
jest.mock("@/components/Health/WalkActivity/StartWalkModal", () => {
  const { View, Text, TouchableOpacity } = require("react-native");
  return ({ visible, topContent, onWalkComplete }) =>
    visible ? (
      <View testID="walk-modal">
        {topContent}
        <TouchableOpacity testID="mock-finish" onPress={() => onWalkComplete({ durationMinutes: 25, notes: "" })}>
          <Text>finish</Text>
        </TouchableOpacity>
      </View>
    ) : null;
});
jest.mock("@/components/Map/MapLocationView", () => {
  const { Text } = require("react-native");
  return ({ polyline }) => <Text testID="map-view">{`p:${polyline?.length || 0}`}</Text>;
});
jest.mock("@/hooks/useProviders", () => ({
  useMyProviders: () => mockProviders,
  useProviderBookings: () => mockBookings,
  useCheckInWalk: () => ({ mutateAsync: mockCheckInAsync, isPending: false }),
  useTrackWalk: () => ({ mutate: jest.fn() }),
  useFinishWalk: () => ({ mutateAsync: mockFinishAsync }),
  useRedeemWalkPickup: () => ({ mutateAsync: jest.fn(), isPending: false }),
  useProviderWalkRequests: () => ({ data: [] }),
  useNearbyWalkRequests: () => mockNearbyRequests,
  useAcceptWalkRequest: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));

import WalkerWalksScreen from "./walker-walks";

beforeEach(() => {
  mockProviders = { data: [{ id: 10, name: "Paw Walks" }], isLoading: false };
  mockBookings = {
    data: [{ id: 1, capability: "walker", booking_status: "confirmed", pet_name: "Rex", pet_id: 3 }],
    refetch: jest.fn(),
  };
  mockNearbyRequests = { data: [] };
  mockCheckInAsync.mockReset().mockResolvedValue({ session: { id: 55 } });
  mockFinishAsync.mockReset();
  mockRequestPerm.mockReset().mockResolvedValue({ status: "granted" });
  mockServicesOn.mockReset().mockResolvedValue(true);
  mockRemove.mockReset();
  mockWatch.mockReset().mockResolvedValue({ remove: mockRemove });
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

async function startWalk(api) {
  fireEvent.press(api.getByText("Start"));
  await waitFor(() => expect(api.getByTestId("walk-modal")).toBeTruthy());
}

test("a failed finish keeps the walk open and GPS running; the retry sends it and closes", async () => {
  const api = render(<WalkerWalksScreen />);
  await startWalk(api);
  await waitFor(() => expect(mockWatch).toHaveBeenCalled());

  mockFinishAsync.mockRejectedValueOnce(new Error("Network request failed"));
  await act(async () => {
    fireEvent.press(api.getByTestId("mock-finish"));
  });
  expect(Alert.alert).toHaveBeenCalledWith("Couldn't finish walk", expect.any(String));
  expect(api.getByTestId("walk-modal")).toBeTruthy(); // still open
  expect(mockRemove).not.toHaveBeenCalled(); // still tracking

  mockFinishAsync.mockResolvedValueOnce({});
  await act(async () => {
    fireEvent.press(api.getByTestId("mock-finish"));
  });
  expect(mockFinishAsync).toHaveBeenLastCalledWith(
    expect.objectContaining({ providerId: 10, sessionId: 55, duration_s: 25 * 60 }),
  );
  expect(api.queryByTestId("walk-modal")).toBeNull();
  expect(mockRemove).toHaveBeenCalled();
});

test("location services off (permission granted): the 'location is off' note, no endless GPS wait (G-11)", async () => {
  mockServicesOn.mockResolvedValue(false);
  const api = render(<WalkerWalksScreen />);
  await startWalk(api);
  await waitFor(() => expect(api.getByTestId("walker-map-denied")).toBeTruthy());
  expect(mockWatch).not.toHaveBeenCalled();
});

test("a watch that throws also shows the 'location is off' note", async () => {
  mockWatch.mockRejectedValue(new Error("Location services are disabled"));
  jest.spyOn(console, "error").mockImplementation(() => {});
  const api = render(<WalkerWalksScreen />);
  await startWalk(api);
  await waitFor(() => expect(api.getByTestId("walker-map-denied")).toBeTruthy());
});

test("a scheduled request shows the local time, not the UTC hour of the raw timestamp", () => {
  mockBookings = { data: [], refetch: jest.fn() };
  mockNearbyRequests = {
    data: [
      { id: 9, status: "open", pet_name: "Milo", when_type: "scheduled", scheduled_at: "2030-01-02T13:00:00Z", distance_km: 1.25 },
    ],
  };
  const api = render(<WalkerWalksScreen />);
  const localHour = String(new Date("2030-01-02T13:00:00Z").getHours()).padStart(2, "0");
  expect(localHour).not.toBe("13"); // the test zone is never UTC
  expect(api.queryByText(/2030-01-02 13:00/)).toBeNull();
  expect(api.getByText(new RegExp(`${localHour}:00`))).toBeTruthy();
  expect(api.getByText(/1[.,]25 km/)).toBeTruthy();
});
