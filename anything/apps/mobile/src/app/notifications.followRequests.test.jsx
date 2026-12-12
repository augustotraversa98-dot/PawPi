// Private accounts (0192): pending follow requests sit at the top of the bell with Accept / Decline, in English and
// Spanish. Their "asked to follow" rows are not listed twice, and one whose request is gone is marked read so the badge
// never counts a row the screen does not show.

import React from "react";
import { fireEvent, render } from "@testing-library/react-native";

const mockLang = { value: "en" };
jest.mock("react-i18next", () => {
  const en = require("@/i18n/testMock").makeReactI18nextMock("en");
  const es = require("@/i18n/testMock").makeReactI18nextMock("es");
  return { ...en, useTranslation: () => (mockLang.value === "es" ? es : en).useTranslation() };
});
const mockPush = jest.fn();
jest.mock("expo-router", () => ({ useRouter: () => ({ back: jest.fn(), push: mockPush }) }));
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/store/socialPetStore", () => ({
  __esModule: true,
  default: (selector) => selector({ notifications: [], markNotificationAsRead: jest.fn(), markAllNotificationsAsRead: jest.fn() }),
}));
const mockDb = { value: [] };
const mockMarkRead = jest.fn();
// The swipe gesture itself is react-native-gesture-handler's; here a "swipe" is a press on a stand-in handle.
jest.mock("@/components/Notifications/SwipeToDelete", () => {
  const { View, Pressable } = require("react-native");
  return {
    __esModule: true,
    default: ({ children, onDelete, testID }) => (
      <View testID={testID}>
        {children}
        <Pressable testID={`${testID}-swipe`} onPress={onDelete} />
      </View>
    ),
  };
});
jest.mock("@/hooks/useNotifications", () => ({
  useNotifications: () => ({ data: mockDb.value, isLoading: false, isError: false, refetch: jest.fn() }),
  useMarkNotificationsRead: () => ({ mutate: mockMarkRead }),
  useDeleteNotifications: () => ({ mutate: jest.fn() }),
}));
const mockRequests = { value: [] };
const mockAnswer = jest.fn();
jest.mock("@/hooks/useFollowRequests", () => ({
  useFollowRequests: () => ({ data: mockRequests.value }),
  useAnswerFollowRequest: () => ({ mutate: mockAnswer }),
}));
jest.mock("@/hooks/useCareAccessGrants", () => ({ useAllCareAccessGrants: () => ({ data: [] }) }));
jest.mock("@/hooks/useRecentVetNotes", () => ({ useRecentVetNotes: () => ({ data: [] }) }));
jest.mock("@/hooks/usePetProfile", () => ({ useCurrentPet: () => ({ data: null }) }));
jest.mock("@/utils/handleNotificationTap", () => ({
  handleNotificationTap: jest.fn(),
  getNotificationDisplayInfo: () => ({ icon: "🔔", color: "#000000" }),
}));

import NotificationsScreen from "./notifications";

const REQUEST = {
  id: 7,
  target_pet_id: 1,
  target_pet_name: "Rex",
  requester_pet_id: 4,
  requester_pet_name: "Milo",
  requester_pet_handle: "milo",
  requester_pet_avatar: null,
  requester_name: "Sam",
  created_at: "2026-12-10T10:00:00Z",
};
const ASKED = { id: 50, type: "follow_request", subject_ref: "4", read_at: null, created_at: "2026-12-10T10:00:00Z", actor_username: "Sam" };

beforeEach(() => {
  jest.clearAllMocks();
  mockLang.value = "en";
  mockRequests.value = [REQUEST];
  mockDb.value = [ASKED];
});

test("a pending request shows once, with Accept and Decline", () => {
  const { getByText, getByTestId, queryAllByText } = render(<NotificationsScreen />);
  expect(getByTestId("follow-requests")).toBeTruthy();
  expect(getByText("Follow requests")).toBeTruthy();
  expect(getByText("Milo wants to follow Rex")).toBeTruthy();
  expect(queryAllByText("asked to follow your pet")).toHaveLength(0);
  fireEvent.press(getByTestId("follow-request-accept-7"));
  expect(mockAnswer).toHaveBeenCalledWith({ id: 7, action: "accept" }, expect.any(Object));
  fireEvent.press(getByTestId("follow-request-decline-7"));
  expect(mockAnswer).toHaveBeenCalledWith({ id: 7, action: "decline" }, expect.any(Object));
  fireEvent.press(getByTestId("follow-request-open-7"));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/pet-profile", params: { petId: "4" } });
  // Still pending: its row is not marked read.
  expect(mockMarkRead).not.toHaveBeenCalled();
});

test("the Requests filter keeps them; Paws does not", () => {
  const { getByTestId, queryByTestId } = render(<NotificationsScreen />);
  fireEvent.press(getByTestId("notifications-filter-Requests"));
  expect(getByTestId("follow-requests")).toBeTruthy();
  fireEvent.press(getByTestId("notifications-filter-Paws"));
  expect(queryByTestId("follow-requests")).toBeNull();
});

test("an 'asked to follow' row whose request is gone is marked read", () => {
  mockRequests.value = [];
  render(<NotificationsScreen />);
  expect(mockMarkRead).toHaveBeenCalledWith({ ids: [50] });
});

test("'accepted your request' reads in Spanish and opens the dog", () => {
  mockLang.value = "es";
  mockRequests.value = [];
  mockDb.value = [{ id: 51, type: "follow_accepted", subject_ref: "1", read_at: "2026-12-10T11:00:00Z", created_at: "2026-12-10T11:00:00Z", actor_username: "Olivia" }];
  const { getByText } = render(<NotificationsScreen />);
  fireEvent.press(getByText("aceptó tu solicitud de seguimiento"));
  expect(mockPush).toHaveBeenCalledWith({ pathname: "/pet-profile", params: { petId: "1" } });
});

test("Spanish request card", () => {
  mockLang.value = "es";
  const { getByText } = render(<NotificationsScreen />);
  expect(getByText("Solicitudes de seguimiento")).toBeTruthy();
  expect(getByText("Milo quiere seguir a Rex")).toBeTruthy();
  expect(getByText("Aceptar")).toBeTruthy();
  expect(getByText("Rechazar")).toBeTruthy();
});
