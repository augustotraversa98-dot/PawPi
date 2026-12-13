// iOS build 50 (Juntadas): the event page that a card opens. Organizer with pet, who's going, the
// address with "Cómo llegar", add to calendar, invite through the share sheet, and the organizer's
// edit + cancel (moved here from the list card, where one tap deleted the juntada).

import React from "react";
import { render, fireEvent, waitFor, act } from "@testing-library/react-native";
import { Alert, Share } from "react-native";

let mockDetail;
let mockRsvp;
let mockCancel;
const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockAddEvent = jest.fn();
const mockRemoveEvent = jest.fn();
const mockOpenUrl = jest.fn();

jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: mockPush, replace: mockReplace, canGoBack: () => false }),
  useLocalSearchParams: () => ({ id: "3" }),
}));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock("es"));
jest.mock("@/components/Map/MapLocationView", () => {
  const { Text } = require("react-native");
  return ({ points }) => <Text testID="event-map">{`m:${points?.length || 0}`}</Text>;
});
jest.mock("@/components/RefreshableScrollView", () => {
  const { View } = require("react-native");
  return { RefreshableScrollView: ({ children }) => <View>{children}</View> };
});
jest.mock("@/components/moderation/ModerationMenu", () => ({ ModerationMenu: () => null }));
jest.mock("@/hooks/useEvents", () => ({
  useEvent: () => mockDetail,
  useRsvpEvent: () => mockRsvp,
  useCancelEvent: () => mockCancel,
}));
jest.mock("@/utils/calendarIntegration", () => ({
  addEventToCalendar: (...a) => mockAddEvent(...a),
  alertCalendarPermissionNeeded: jest.fn(),
  removeSurfaceEventFromCalendar: (...a) => mockRemoveEvent(...a),
}));
jest.mock("@/utils/openExternalUrl", () => ({ openUrlOrAlert: (...a) => mockOpenUrl(...a) }));

import EventDetailScreen from "./event-detail";

const EVENT = {
  id: 3,
  title: "Juntada acampo grande",
  starts_at: "2030-12-15T19:07:00Z",
  location_name: "B1791, Pilar",
  address: "B1791, Pilar",
  lat: -34.45,
  lng: -58.91,
  attendee_count: 1,
  host_user_id: 7,
  host_name: "Tats",
  host_username: "augustotraversa_7414",
  host_pet_name: "Rocco",
  is_host: true,
  my_rsvp: "going",
  my_calendar_event_id: "evt-7",
};

let alertSpy;
beforeEach(() => {
  mockDetail = {
    data: { event: EVENT, attendees: [{ user_id: 7, name: "Tats", pet_name: "Rocco" }] },
    isLoading: false,
    refetch: jest.fn(),
  };
  mockRsvp = { mutate: jest.fn(), isPending: false };
  mockCancel = { mutate: jest.fn() };
  mockPush.mockReset();
  mockReplace.mockReset();
  mockAddEvent.mockReset().mockResolvedValue({ success: true, eventId: "evt-9" });
  mockRemoveEvent.mockReset().mockResolvedValue({ success: true });
  mockOpenUrl.mockReset();
  alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
});
afterEach(() => alertSpy.mockRestore());

it("shows the organizer with their pet, who's going, the place, a map and Cómo llegar", () => {
  const { getByTestId, getAllByText } = render(<EventDetailScreen />);
  expect(getAllByText("Tats con Rocco")).toHaveLength(2); // organizer + first of "Quiénes van"
  expect(getByTestId("event-attendee-7")).toBeTruthy();
  expect(getByTestId("event-detail-place").props.children).toBe("B1791, Pilar");
  expect(getByTestId("event-map").props.children).toBe("m:1");
  fireEvent.press(getByTestId("event-detail-directions"));
  expect(mockOpenUrl).toHaveBeenCalledWith(expect.stringContaining("-34.45,-58.91"));
});

it("an event nobody is going to says so, with no made-up names", () => {
  mockDetail.data = { event: { ...EVENT, attendee_count: 0, is_host: false, my_rsvp: null }, attendees: [] };
  const { getByTestId, queryByTestId } = render(<EventDetailScreen />);
  expect(getByTestId("event-detail-no-attendees")).toBeTruthy();
  expect(queryByTestId("event-edit")).toBeNull();
  expect(queryByTestId("event-detail-cancel")).toBeNull();
});

it("add to calendar works before RSVPing and marks you as going", async () => {
  mockDetail.data.event = { ...EVENT, is_host: false, my_rsvp: null, my_calendar_event_id: null };
  const { getByTestId } = render(<EventDetailScreen />);
  fireEvent.press(getByTestId("event-detail-calendar"));
  await waitFor(() => expect(mockAddEvent).toHaveBeenCalled());
  expect(mockRsvp.mutate).toHaveBeenCalledWith(
    expect.objectContaining({ eventId: 3, status: "going", calendar_event_id: "evt-9" }),
    expect.anything(),
  );
});

it("Invitar opens the share sheet with what, when, where and a maps link", async () => {
  const shareSpy = jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction" });
  const { getByTestId } = render(<EventDetailScreen />);
  fireEvent.press(getByTestId("event-detail-invite"));
  const msg = shareSpy.mock.calls[0][0].message;
  expect(msg).toContain("Juntada acampo grande");
  expect(msg).toContain("B1791, Pilar");
  expect(msg).toContain("https://maps.google.com/?q=-34.45,-58.91");
  expect(msg).toContain("pawpi.info");
  shareSpy.mockRestore();
});

it("the organizer's pencil opens the form in edit mode", () => {
  const { getByTestId } = render(<EventDetailScreen />);
  fireEvent.press(getByTestId("event-edit"));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/event-create", params: { id: "3" } });
});

it("cancelling asks first, removes the organizer's calendar entry and leaves the page", async () => {
  const { getByTestId } = render(<EventDetailScreen />);
  fireEvent.press(getByTestId("event-detail-cancel"));
  expect(mockCancel.mutate).not.toHaveBeenCalled();
  alertSpy.mock.calls[0][2].find((b) => b.style === "destructive").onPress();
  mockCancel.mutate.mock.calls[0][1].onSuccess();
  await act(async () => {});
  expect(mockRemoveEvent).toHaveBeenCalledWith("evt-7");
  expect(mockReplace).toHaveBeenCalledWith("/events");
});

it("a calendar removal failure after a cancel never throws", async () => {
  mockRemoveEvent.mockRejectedValue(new Error("denied"));
  const { getByTestId } = render(<EventDetailScreen />);
  fireEvent.press(getByTestId("event-detail-cancel"));
  alertSpy.mock.calls[0][2].find((b) => b.style === "destructive").onPress();
  mockCancel.mutate.mock.calls[0][1].onSuccess();
  await act(async () => {});
});

it("a deleted or hidden event shows a clean notice", () => {
  mockDetail.data = { event: null, attendees: [] };
  const { getByTestId } = render(<EventDetailScreen />);
  expect(getByTestId("event-detail-gone")).toBeTruthy();
});

it("a failed cancel shows a translated error instead of failing silently", () => {
  const { getByTestId } = render(<EventDetailScreen />);
  fireEvent.press(getByTestId("event-detail-cancel"));
  alertSpy.mock.calls[0][2].find((b) => b.style === "destructive").onPress();
  expect(mockCancel.mutate).toHaveBeenCalledWith(3, expect.objectContaining({ onError: expect.any(Function) }));
  mockCancel.mutate.mock.calls[0][1].onError(new Error("Failed to cancel event"));
  expect(alertSpy.mock.calls.map((c) => c[0])).toContain("No se pudo cancelar el evento");
});
