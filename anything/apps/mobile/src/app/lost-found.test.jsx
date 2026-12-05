// Render pins for the Lost & Found screen (ticket 2.48):
//   - active alerts render in the "near me" tab; tapping reports a sighting;
//   - the "My pet" tab marks the current pet lost (fires markLost);
//   - when the pet is already lost, the active report shows a Resolve action.
// Native deps (maps, location) + data hooks are mocked.

import React from "react";
import { render, fireEvent } from "@testing-library/react-native";
import { Alert } from "react-native";

let mockNearby;
let mockMine;
let mockReport;
let mockMark;
let mockSighting;
let mockResolve;

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("expo-location", () => ({
  // Location refused for good (H-09 helper reads this first): no in-app reason, no system dialog.
  getForegroundPermissionsAsync: jest.fn().mockResolvedValue({ status: "denied", canAskAgain: false }),
  requestForegroundPermissionsAsync: jest.fn().mockResolvedValue({ status: "denied" }),
  getCurrentPositionAsync: jest.fn(),
}));
jest.mock("@/components/SocialWalks/WalkMapPicker", () => {
  const { Text, TouchableOpacity } = require("react-native");
  return ({ onPick }) => (
    <TouchableOpacity testID="mock-pin" onPress={() => onPick({ lat: 40.7, lng: -74 })}>
      <Text>pin</Text>
    </TouchableOpacity>
  );
});
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: { id: 1, name: "Rex" } }),
}));
jest.mock("@/hooks/useLostFound", () => ({
  useLostReports: () => mockNearby,
  useMyLostReports: () => mockMine,
  useLostReport: () => mockReport,
  useMarkLost: () => mockMark,
  useReportSighting: () => mockSighting,
  useResolveLost: () => mockResolve,
}));

import LostFoundScreen from "./lost-found";

beforeEach(() => {
  mockNearby = {
    data: [{ id: 5, pet_id: 9, pet_name: "Buddy", last_seen_area: "Park", status: "active" }],
    isLoading: false,
  };
  mockMine = { data: [] };
  mockReport = { data: { report: {}, sightings: [] } };
  mockMark = { mutate: jest.fn(), isPending: false };
  mockSighting = { mutate: jest.fn(), isPending: false };
  mockResolve = { mutate: jest.fn(), isPending: false };
});

test("active alerts render in the near-me tab", () => {
  const { getByText } = render(<LostFoundScreen />);
  expect(getByText("Buddy")).toBeTruthy();
  expect(getByText(/Last seen: Park/)).toBeTruthy();
});

test("reporting a sighting fires the sighting mutation", () => {
  const { getByTestId } = render(<LostFoundScreen />);
  fireEvent.press(getByTestId("report-sighting-5"));
  fireEvent.changeText(getByTestId("sighting-note"), "Saw it near the lake");
  fireEvent.press(getByTestId("sighting-submit"));
  expect(mockSighting.mutate).toHaveBeenCalledTimes(1);
  expect(mockSighting.mutate.mock.calls[0][0]).toMatchObject({ note: "Saw it near the lake" });
});

test("the My pet tab marks the current pet lost", () => {
  const { getByTestId } = render(<LostFoundScreen />);
  fireEvent.press(getByTestId("tab-mine"));
  fireEvent.press(getByTestId("mark-lost-open"));
  fireEvent.press(getByTestId("mock-pin")); // drop a last-seen pin
  fireEvent.changeText(getByTestId("lost-area"), "Main St");
  fireEvent.press(getByTestId("mark-lost-submit"));
  expect(mockMark.mutate).toHaveBeenCalledTimes(1);
  expect(mockMark.mutate.mock.calls[0][0]).toMatchObject({
    petId: 1,
    lat: 40.7,
    lng: -74,
    lastSeenArea: "Main St",
  });
});

test("an already-lost pet shows the resolve action, which asks before ending lost mode", () => {
  const alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  mockMine = { data: [{ id: 7, pet_id: 1, pet_name: "Rex", status: "active", last_seen_area: "Park" }] };
  const { getByTestId } = render(<LostFoundScreen />);
  fireEvent.press(getByTestId("tab-mine"));
  fireEvent.press(getByTestId("resolve-lost"));
  // Night run 2 R2-G-10: one stray tap used to resolve the alert for everyone nearby.
  expect(mockResolve.mutate).not.toHaveBeenCalled();
  expect(alertSpy).toHaveBeenCalledTimes(1);
  const buttons = alertSpy.mock.calls[0][2];
  expect(buttons[0].style).toBe("cancel");
  buttons[1].onPress();
  expect(mockResolve.mutate).toHaveBeenCalledWith(7);
  alertSpy.mockRestore();
});

describe("Lost & Found — unsaved forms (R2-G-09/R2-G-11)", () => {
  let alertSpy;
  beforeEach(() => {
    alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  });
  afterEach(() => alertSpy.mockRestore());

  it("closing a filled lost-mode form asks to discard; Keep editing keeps it", () => {
    const { getByTestId } = render(<LostFoundScreen />);
    fireEvent.press(getByTestId("tab-mine"));
    fireEvent.press(getByTestId("mark-lost-open"));
    fireEvent.changeText(getByTestId("lost-notes"), "Red collar, shy 🐶 ñandú");
    fireEvent.press(getByTestId("mark-close"));
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy.mock.calls[0][0]).toBe("Discard changes?");
    expect(getByTestId("lost-notes").props.value).toBe("Red collar, shy 🐶 ñandú");
  });

  it("closing an empty lost-mode form closes without asking", () => {
    const { getByTestId } = render(<LostFoundScreen />);
    fireEvent.press(getByTestId("tab-mine"));
    fireEvent.press(getByTestId("mark-lost-open"));
    fireEvent.changeText(getByTestId("lost-notes"), "   ");
    fireEvent.press(getByTestId("mark-close"));
    expect(alertSpy).not.toHaveBeenCalled();
  });

  it("a sighting note typed for one dog is not shown for another", () => {
    mockNearby = {
      data: [
        { id: 5, pet_name: "Buddy", last_seen_area: "Park" },
        { id: 6, pet_name: "Luna", last_seen_area: "Plaza" },
      ],
      isLoading: false,
    };
    const { getByTestId } = render(<LostFoundScreen />);
    fireEvent.press(getByTestId("report-sighting-5"));
    fireEvent.changeText(getByTestId("sighting-note"), "Near the lake");
    // Discard via the confirmation, then open the other dog.
    fireEvent.press(getByTestId("sighting-close"));
    alertSpy.mock.calls[0][2][1].onPress();
    fireEvent.press(getByTestId("report-sighting-6"));
    expect(getByTestId("sighting-note").props.value).toBe("");
  });
});

// Consistency audit S-02: a failed nearby fetch must not read as "no lost pets nearby".
describe("Lost & Found — failed load", () => {
  it("shows a retryable error instead of the 'none nearby' empty state", () => {
    const refetch = jest.fn();
    mockNearby = { data: undefined, isLoading: false, isError: true, refetch };
    const { getByTestId, queryByText } = render(<LostFoundScreen />);
    expect(getByTestId("lost-error")).toBeTruthy();
    expect(queryByText("lostFound.noneNearby")).toBeNull();
    fireEvent.press(getByTestId("lost-error-retry"));
    expect(refetch).toHaveBeenCalled();
  });
});

// R2-G-22 (night 7): while my reports load, "is safe" + "Mark as lost" must not flash.
test("My pet tab shows a spinner while my reports load, then the active report", () => {
  mockMine = { data: undefined, isLoading: true };
  const s = render(<LostFoundScreen />);
  fireEvent.press(s.getByTestId("tab-mine"));
  expect(s.getByTestId("my-reports-loading")).toBeTruthy();
  expect(s.queryByTestId("mark-lost-open")).toBeNull();
  mockMine = { data: [{ id: 7, pet_id: 1, pet_name: "Rex", status: "active", last_seen_area: "Park" }], isLoading: false };
  s.rerender(<LostFoundScreen />);
  expect(s.queryByTestId("my-reports-loading")).toBeNull();
  expect(s.getByTestId("resolve-lost")).toBeTruthy();
});
