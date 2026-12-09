// Android WITHOUT a Google Maps key: a mounted react-native-maps MapView crashes the app, so the
// shared map components must never mount one — the picker keeps its address field / "My location"
// and the viewer shows an "Open in Maps" card built from the real coordinates.

import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { Linking } from "react-native";

jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (k) => k }),
}));
jest.mock("@/hooks/useSearch", () => ({ useDebouncedValue: (v) => v }));
jest.mock("expo-location", () => ({
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  reverseGeocodeAsync: jest.fn(),
  geocodeAsync: jest.fn(),
}));
jest.mock("@/utils/mapsAvailable", () => ({
  __esModule: true,
  mapsAvailable: () => false,
  default: () => false,
}));

const mockMapMounted = jest.fn();
jest.mock("react-native-maps", () => {
  const React = require("react");
  const { View } = require("react-native");
  const MapView = (props) => {
    mockMapMounted(props.testID);
    return React.createElement(View, { testID: props.testID });
  };
  return {
    __esModule: true,
    default: MapView,
    MapView,
    Marker: () => null,
    Polyline: () => null,
    PROVIDER_DEFAULT: "default",
  };
});

import MapLocationPicker from "./MapLocationPicker";
import MapLocationView from "./MapLocationView";

beforeEach(() => {
  mockMapMounted.mockClear();
  jest.spyOn(Linking, "openURL").mockResolvedValue(true);
});

describe("MapLocationView without a maps key (Android)", () => {
  it("never mounts a MapView and opens the real coordinates in Maps", () => {
    const { getByTestId, queryByTestId } = render(
      <MapLocationView points={[{ lat: 40.7, lng: -74 }]} />,
    );
    expect(mockMapMounted).not.toHaveBeenCalled();
    expect(queryByTestId("map-location-view-map")).toBeNull();
    fireEvent.press(getByTestId("map-location-view-open-maps"));
    expect(Linking.openURL).toHaveBeenCalledWith(
      "https://www.google.com/maps/search/?api=1&query=40.7,-74",
    );
  });

  it("falls back to the last route point when only a polyline is given", () => {
    const { getByTestId } = render(
      <MapLocationView
        polyline={[
          { lat: 1, lng: 2 },
          { lat: 3, lng: 4 },
        ]}
      />,
    );
    fireEvent.press(getByTestId("map-location-view-open-maps"));
    expect(Linking.openURL).toHaveBeenCalledWith(
      "https://www.google.com/maps/search/?api=1&query=3,4",
    );
  });

  // R6-1-04 / R6-3-03: a phone with nothing that opens the link must not raise an unhandled rejection;
  // openUrlOrAlert catches the failure and says so.
  it("handles a failed open (no maps or browser app) with a message", async () => {
    const { Alert } = require("react-native");
    const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const spy = jest.spyOn(Linking, "openURL");
    spy.mockClear();
    spy.mockRejectedValue(new Error("No Activity found"));
    const { getByTestId } = render(<MapLocationView points={[{ lat: 1, lng: 2 }]} />);
    fireEvent.press(getByTestId("map-location-view-open-maps"));
    await waitFor(() => expect(alertSpy).toHaveBeenCalledTimes(1));
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockResolvedValue(true);
    alertSpy.mockRestore();
  });

  it("keeps the neutral empty state when there are no valid points (no fake coordinates)", () => {
    const { getByTestId, queryByTestId } = render(<MapLocationView points={[]} />);
    expect(getByTestId("map-location-view-empty")).toBeTruthy();
    expect(queryByTestId("map-location-view-open-maps")).toBeNull();
    expect(mockMapMounted).not.toHaveBeenCalled();
  });
});

describe("MapLocationPicker without a maps key (Android)", () => {
  it("never mounts a MapView but keeps the address field and 'My location'", () => {
    const { getByTestId, queryByTestId, getByText } = render(
      <MapLocationPicker value={null} onChange={() => {}} showAddress address="" onAddressChange={() => {}} />,
    );
    expect(mockMapMounted).not.toHaveBeenCalled();
    expect(queryByTestId("map-location-picker-map")).toBeNull();
    expect(getByTestId("map-location-picker-locate")).toBeTruthy();
    expect(getByText("mapFallback.addressOrLocation")).toBeTruthy();
  });
});
